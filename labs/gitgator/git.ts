// isomorphic-git 上的薄层：给真实 PushScanner 的 ObjectSource 适配器、新提交列表、把对象拷到虚拟 GitHub。
import * as git from 'isomorphic-git';
import { toByteText } from './vendor/domain/scan/byte-text.mjs';

export type Fs = git.PromiseFsClient;
export interface WorkRepo { fs: Fs; dir: string }
export interface BareRepo { fs: Fs; gitdir: string }
export type RepoAt = WorkRepo | BareRepo;
export const ZERO = '0'.repeat(40);
const OBJECT_TYPES = ['blob', 'tree', 'commit', 'tag'] as const;

const gitdirOf = (repo: RepoAt) => ('gitdir' in repo ? repo.gitdir : `${repo.dir}/.git`);
// shortcut: 只读松散对象；lab 里的仓从不 gc / 打包，出现 pack 时改用 isomorphic-git 的 pack 读取
const loosePath = (repo: RepoAt, oid: string) => `${gitdirOf(repo)}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;

/** 松散对象原文（zlib 压缩的 "<type> <size>\0<content>"）；不存在时 undefined */
async function readLoose(repo: RepoAt, oid: string): Promise<Uint8Array | undefined> {
  try {
    return (await repo.fs.promises.readFile(loosePath(repo, oid))) as Uint8Array;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function tryRead<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if ((error as { code?: string }).code === 'NotFoundError') return undefined;
    throw error;
  }
}

/** 从 tips 出发、不进 stop 的全部提交（新的在前） */
export async function walkCommits(repo: RepoAt, tips: readonly string[], stop: ReadonlySet<string> = new Set()) {
  const seen = new Set<string>();
  const out: { oid: string; commit: any }[] = [];
  const queue = [...tips];
  while (queue.length > 0) {
    const oid = queue.shift() as string;
    if (seen.has(oid) || stop.has(oid)) continue;
    seen.add(oid);
    const found = await tryRead(() => git.readCommit({ ...repo, oid }));
    if (found === undefined) continue;
    out.push({ oid, commit: found.commit });
    queue.push(...found.commit.parent);
  }
  return out;
}

async function collectTree(repo: RepoAt, oid: string, into: Set<string>) {
  if (into.has(oid)) return;
  into.add(oid);
  const { tree } = await git.readTree({ ...repo, oid });
  for (const entry of tree) {
    if (entry.type === 'tree') await collectTree(repo, entry.oid, into);
    else if (entry.type === 'blob') into.add(entry.oid);
  }
}

/** gitGator 的 ObjectSource 接口（src/port/object-source.ts），按 rev-list --objects --boundary 的语义实现 */
export class IsoObjectSource {
  repo: RepoAt;
  constructor(repo: RepoAt) {
    this.repo = repo;
  }

  async filterExistingCommits(oids: readonly string[]) {
    const kept: string[] = [];
    for (const oid of new Set(oids)) {
      if (await tryRead(() => git.readCommit({ ...this.repo, oid }))) kept.push(oid);
    }
    return kept;
  }

  async listNewObjects(tip: string, exclude: readonly string[]) {
    const old = await walkCommits(this.repo, exclude);
    const oldCommits = new Set(old.map((c) => c.oid));
    const oldObjects = new Set<string>();
    for (const { commit } of old) await collectTree(this.repo, commit.tree, oldObjects);
    const fresh = await walkCommits(this.repo, [tip], oldCommits);
    const boundary = [...new Set(fresh.flatMap(({ commit }) => commit.parent.filter((p: string) => oldCommits.has(p))))];
    const objects: { oid: string; path: string }[] = [];
    const seen = new Set<string>();
    const add = (oid: string, path: string) => {
      const key = `${oid}\0${path}`;
      if (!seen.has(key)) {
        seen.add(key);
        objects.push({ oid, path });
      }
    };
    const walkTree = async (oid: string, path: string) => {
      if (oldObjects.has(oid)) return;
      add(oid, path);
      const { tree } = await git.readTree({ ...this.repo, oid });
      for (const entry of tree) {
        const child = path === '' ? entry.path : `${path}/${entry.path}`;
        if (entry.type === 'tree') await walkTree(entry.oid, child);
        else if (entry.type === 'blob' && !oldObjects.has(entry.oid)) add(entry.oid, child);
      }
    };
    for (const { oid, commit } of fresh) {
      add(oid, '');
      await walkTree(commit.tree, '');
    }
    return { objects, boundary };
  }

  async readObjects(queries: readonly string[]) {
    return Promise.all(queries.map((query) => this.readOne(query)));
  }

  private async readOne(query: string) {
    const colon = query.indexOf(':');
    const oid = colon === -1 ? query : await this.resolvePath(query.slice(0, colon), query.slice(colon + 1));
    if (oid === undefined) return undefined;
    const raw = await readLoose(this.repo, oid);
    if (raw === undefined) return undefined;
    const bytes = await inflate(raw);
    const nul = bytes.indexOf(0);
    const type = new TextDecoder().decode(bytes.subarray(0, nul)).split(' ')[0];
    const known = OBJECT_TYPES.find((t) => t === type);
    if (known === undefined) throw new Error(`object ${oid} has unknown type ${String(type)}`);
    return { oid, type: known, body: toByteText(bytes.subarray(nul + 1)) };
  }

  /** <commit>:<path> 指向的对象；空 path 是根 tree */
  private async resolvePath(commitOid: string, filepath: string) {
    const found = await tryRead(() => git.readCommit({ ...this.repo, oid: commitOid }));
    let oid = found?.commit.tree;
    for (const segment of filepath === '' ? [] : filepath.split('/')) {
      if (oid === undefined) return undefined;
      const current: string = oid;
      const tree = await tryRead(() => git.readTree({ ...this.repo, oid: current }));
      oid = tree?.tree.find((entry) => entry.path === segment)?.oid;
    }
    return oid;
  }

  async readLfsObject() {
    return undefined;
  }
}

/** 把 tip 可达、目的地没有的对象原样写进目的地（虚拟 GitHub 收推送） */
export async function copyObjects(from: RepoAt, to: RepoAt, tip: string, remoteKnown: readonly string[]) {
  const source = new IsoObjectSource(from);
  const known = await source.filterExistingCommits(remoteKnown);
  const { objects } = await source.listNewObjects(tip, known);
  for (const oid of new Set(objects.map((o) => o.oid))) {
    const raw = await readLoose(from, oid);
    if (raw === undefined) throw new Error(`object ${oid} is missing from the pushing repo`);
    const target = loosePath(to, oid);
    await to.fs.promises.mkdir(target.slice(0, target.lastIndexOf('/'))).catch((error: { code?: string }) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await to.fs.promises.writeFile(target, raw);
  }
}
