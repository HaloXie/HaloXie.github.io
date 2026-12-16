// 这台机器的状态：本机文件（含 gitGator 配置与两份日志）、本机仓、虚拟 GitHub、账号权限。全部存在两个文件系统命名空间里，界面订阅 snapshot。
import * as git from 'isomorphic-git';
import { formatIdentity } from './vendor/domain/identity.mjs';
import { parseConfig } from './vendor/domain/config.mjs';
import { parseAllowList } from './vendor/domain/scan/allow-list.mjs';
import { formatLogLine, recentLogLines } from './vendor/app/push-log.mjs';
import { FileNotFoundError, type FileSystem } from './vendor/port/file-system.mjs';
import { copyObjects, tryRead, walkCommits, type Fs, type RepoAt, type WorkRepo, type BareRepo } from './git.ts';
import { push as gatewayPush, type PushResult } from './gateway.ts';
import { words, type Lang } from './locale.ts';
import { AWS_SAMPLE } from './sample.ts';

export const HOME = '/Users/you';
const CONFIG_DIR = `${HOME}/.config/gitgator`;
const PUSH_LOG = '/var/log/gitgator/push.jsonl';
const ROUTE_LOG = `${HOME}/.local/state/gitgator/route.jsonl`;
const STATE_FILE = '/.lab/state.json';
const META_FILE = '/repos.json';
const NOREPLY = 'halo@users.noreply.github.com';

export type ScenarioId = 'clean' | 'secret' | 'false-positive' | 'identity' | 'owners' | 'install';
export const SCENARIOS: readonly ScenarioId[] = ['clean', 'secret', 'false-positive', 'identity', 'owners'];

interface State {
  scenario: ScenarioId;
  installed: boolean;
  user: { name: string; email: string };
  cwd: string;
}

export interface PushEvent {
  verdict: 'allow' | 'deny';
  ms: number;
}

export interface MachineOptions {
  /** 打开一个命名空间；wipe 为真时先清空 */
  openFs: (name: string, wipe: boolean) => Fs;
  lang: Lang;
  now?: () => number;
}

export class Machine {
  options: MachineOptions;
  lang: Lang;
  fs!: Fs;
  github!: Fs;
  state!: State;
  private listeners = new Set<() => void>();
  private pushListeners = new Set<(event: PushEvent) => void>();

  constructor(options: MachineOptions) {
    this.options = options;
    this.lang = options.lang;
  }

  now() {
    return (this.options.now ?? Date.now)();
  }

  /** 打开已有存档；没有就按默认场景铺 */
  async start(): Promise<void> {
    this.fs = this.options.openFs('gitgator-lab-local', false);
    this.github = this.options.openFs('gitgator-lab-github', false);
    const saved = await this.readText(STATE_FILE);
    if (saved === undefined) return this.load('clean');
    this.state = JSON.parse(saved);
    this.emit();
  }

  /** 清空两个命名空间，铺好某个场景的起点 */
  async load(scenario: ScenarioId): Promise<void> {
    this.fs = this.options.openFs('gitgator-lab-local', true);
    this.github = this.options.openFs('gitgator-lab-github', true);
    const installed = scenario !== 'install';
    this.state = { scenario, installed, user: { name: 'Halo', email: NOREPLY }, cwd: `${HOME}/demo` };
    await this.mkdirp(HOME);
    await this.writeText(META_FILE, '{}', this.github);
    await this.writeGatorFiles();
    await this.seedRepo('demo', 'halo/demo', 'public');
    const demo = this.repo(`${HOME}/demo`);
    if (scenario === 'clean') await this.writeText(`${HOME}/demo/notes.md`, '# Notes\n\n- The gateway scans every push.\n');
    if (scenario === 'secret' || scenario === 'install') {
      // AWS_SAMPLE 未定时留空位：访客按终端提示自己把 key 追加进来
      const key = AWS_SAMPLE === undefined ? '' : `AWS_ACCESS_KEY_ID=${AWS_SAMPLE}\n`;
      await this.writeText(`${HOME}/demo/config/prod.env`, `AWS_REGION=us-east-1\n${key}`);
    }
    if (scenario === 'false-positive') await this.writeText(`${HOME}/demo/NOTICE`, 'Forked from the acme-corp SDK (MIT)\n');
    if (scenario === 'identity') {
      await this.setUser('email', 'halo@work.example');
      await this.writeText(`${HOME}/demo/README.md`, '# demo\n\nA small demo repository.\n');
      await git.add({ ...demo, filepath: 'README.md' });
      await this.commit(demo, 'fix typo');
    }
    if (scenario === 'owners') {
      await this.seedRepo('sdk', 'acme-corp/sdk', 'public');
      const sdk = this.repo(`${HOME}/sdk`);
      await this.writeText(`${HOME}/sdk/patch.md`, 'Local patch notes\n');
      await git.add({ ...sdk, filepath: 'patch.md' });
      await this.commit(sdk, 'add patch notes');
      this.state.cwd = `${HOME}/sdk`;
    }
    await this.save();
    this.emit();
  }

  /** 已装：gitGator 的三份文件与全局 pushInsteadOf；没装：只有 ~/.gitconfig 的 user */
  private async writeGatorFiles() {
    await this.writeText(`${HOME}/.gitconfig`, gitconfigText(this.state));
    if (!this.state.installed) return;
    const config = `lang = ${this.lang}\nlogin = halo\nowners = halo\nidentity = Halo <${NOREPLY}>\npass_hosts =\n`;
    await this.writeText(`${CONFIG_DIR}/config`, config);
    await this.writeText(`${CONFIG_DIR}/keywords`, '# private keywords: checked for public repos only\nacme-corp\n');
    await this.writeText(`${CONFIG_DIR}/allow`, '');
  }

  /** 本机 ~/<dir> 与虚拟 GitHub 上同一个仓：一条初始提交，origin 指向 GitHub，origin/main 跟上 */
  private async seedRepo(dir: string, slug: string, visibility: 'public' | 'private') {
    const local = this.repo(`${HOME}/${dir}`);
    await this.mkdirp(local.dir as string);
    await git.init({ ...local, defaultBranch: 'main' });
    await this.writeText(`${local.dir}/README.md`, `# ${slug.split('/')[1]}\n`);
    await git.add({ ...local, filepath: 'README.md' });
    const oid = await this.commit(local, 'initial commit', { name: 'Halo', email: NOREPLY });
    const url = `https://github.com/${slug}.git`;
    await git.addRemote({ ...local, remote: 'origin', url });
    const remote = await this.createGithubRepo(slug, visibility);
    await copyObjects(local, remote, oid, []);
    await git.writeRef({ ...remote, ref: 'refs/heads/main', value: oid, force: true });
    await git.writeRef({ ...local, ref: 'refs/remotes/origin/main', value: oid, force: true });
  }

  private async createGithubRepo(slug: string, visibility: 'public' | 'private'): Promise<BareRepo> {
    const meta = JSON.parse((await this.readText(META_FILE, this.github)) ?? '{}');
    meta[slug.toLowerCase()] = { name: slug, visibility };
    await this.writeText(META_FILE, JSON.stringify(meta), this.github);
    const gitdir = `/${slug.toLowerCase()}.git`;
    await this.mkdirp(gitdir, this.github);
    await git.init({ fs: this.github, dir: gitdir, bare: true, defaultBranch: 'main' });
    return { fs: this.github, gitdir };
  }

  async githubRepos() {
    const meta = JSON.parse((await this.readText(META_FILE, this.github)) ?? '{}');
    return Object.entries(meta).map(([slug, info]: [string, any]) => ({
      slug,
      name: info.name as string,
      visibility: info.visibility as 'public' | 'private',
      repo: { fs: this.github, gitdir: `/${slug}.git` } satisfies BareRepo,
    }));
  }

  repo(dir: string): WorkRepo {
    return { fs: this.fs, dir };
  }

  /** 用 user.name / user.email 提交（仓配置优先，没有用全局），时间取当前 */
  async commit(repo: RepoAt, message: string, author?: { name: string; email: string }, extra: Record<string, unknown> = {}) {
    const who = author ?? (await this.identityFor(repo));
    const stamp = { ...who, timestamp: Math.floor(this.now() / 1000), timezoneOffset: 0 };
    return git.commit({ ...repo, message, author: stamp, committer: stamp, ...extra });
  }

  async identityFor(repo: RepoAt) {
    const name = (await tryRead(() => git.getConfig({ ...repo, path: 'user.name' }))) ?? this.state.user.name;
    const email = (await tryRead(() => git.getConfig({ ...repo, path: 'user.email' }))) ?? this.state.user.email;
    return { name: name as string, email: email as string };
  }

  async setUser(key: 'name' | 'email', value: string) {
    this.state.user[key] = value;
    await this.writeText(`${HOME}/.gitconfig`, gitconfigText(this.state));
  }

  /** git push：没装就直推虚拟 GitHub；装了就走 helper 分流 + 网关 */
  async push(dir: string, remoteName: string, branch: string, out: (text: string) => void): Promise<number> {
    const t = words(this.lang);
    const local = this.repo(dir);
    const remotes = await git.listRemotes({ ...local });
    const remote = remotes.find((r: { remote: string }) => r.remote === remoteName);
    if (remote === undefined) {
      out(`fatal: '${remoteName}' does not appear to be a git repository\n`);
      return 128;
    }
    const newOid = await tryRead(() => git.resolveRef({ ...local, ref: branch }));
    if (newOid === undefined) {
      out(`error: src refspec ${branch} does not match any\n`);
      return 1;
    }
    const slug = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(remote.url)?.[1];
    const target = slug === undefined ? undefined : (await this.githubRepos()).find((r) => r.slug === slug.toLowerCase());
    const remoteOld = target === undefined ? undefined : await tryRead(() => git.resolveRef({ ...target.repo, ref: `refs/heads/${branch}` }));
    if (remoteOld === newOid) {
      out('Everything up-to-date\n');
      return 0;
    }
    if (remoteOld !== undefined && !(await git.isDescendent({ ...local, oid: newOid, ancestor: remoteOld }).catch(() => false))) {
      out(`To ${remote.url}\n ! [rejected]        ${branch} -> ${branch} (fetch first)\nerror: failed to push some refs to '${remote.url}'\n`);
      return 1;
    }
    if (!this.state.installed) {
      if (target === undefined) {
        out(`remote: Repository not found.\nfatal: repository '${remote.url}' not found\n`);
        return 128;
      }
      await this.forward(local, target.repo, branch, newOid, remoteOld);
      out(`${t.direct}\nTo ${remote.url}\n   ${short(remoteOld)}..${short(newOid)}  ${branch} -> ${branch}\n`);
      this.emitPush({ verdict: 'allow', ms: 0 });
      return 0;
    }
    const started = performance.now();
    const result: PushResult = await gatewayPush({
      local,
      url: remote.url,
      siblingUrls: remotes.map((r: { url: string }) => r.url),
      branch,
      policy: {
        config: (await this.readText(`${CONFIG_DIR}/config`)) ?? '',
        keywords: (await this.readText(`${CONFIG_DIR}/keywords`)) ?? '',
        allow: (await this.readText(`${CONFIG_DIR}/allow`)) ?? '',
      },
      findGithub: async (s) => {
        const found = (await this.githubRepos()).find((r) => r.slug === s.toLowerCase());
        return found === undefined ? undefined : { repo: found.repo, name: found.name, visibility: found.visibility };
      },
      now: () => this.now(),
    });
    const ms = performance.now() - started;
    await this.appendLog(ROUTE_LOG, result.route);
    if (result.kind !== 'refused') await this.appendLog(PUSH_LOG, result.audit);
    if (result.kind === 'allowed') {
      await this.forward(local, result.github.repo, branch, newOid, remoteOld);
      out(`To ${remote.url}\n   ${short(remoteOld)}..${short(newOid)}  ${branch} -> ${branch}\n`);
    } else {
      out(`${result.text}error: failed to push some refs to '${remote.url}'\n`);
    }
    this.emitPush({ verdict: result.kind === 'allowed' ? 'allow' : 'deny', ms });
    return result.kind === 'allowed' ? 0 : 1;
  }

  private async forward(local: RepoAt, remote: RepoAt, branch: string, newOid: string, remoteOld: string | undefined) {
    await copyObjects(local, remote, newOid, remoteOld === undefined ? [] : [remoteOld]);
    await git.writeRef({ ...remote, ref: `refs/heads/${branch}`, value: newOid, force: true });
    await git.writeRef({ ...local, ref: `refs/remotes/origin/${branch}`, value: newOid, force: true });
  }

  /** 一行一个 JSON，ts 在最前、其余键按字典序（同 gitGator 日志） */
  private async appendLog(file: string, record: Record<string, unknown>) {
    const sorted = Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
    const line = JSON.stringify({ ts: localTimestamp(new Date(this.now())), ...sorted });
    await this.writeText(file, `${(await this.readText(file)) ?? ''}${line}\n`);
  }

  /** gitgator log [n]：真实 recentLogLines + formatLogLine */
  async logLines(count: number): Promise<string[]> {
    const fileSystem: Pick<FileSystem, 'readText'> = {
      readText: async (file: string) => {
        const text = await this.readText(file);
        if (text === undefined) throw new FileNotFoundError(file);
        return text;
      },
    };
    // recentLogLines 只调 readText（vendor/app/push-log 的 readIfPresent）
    const lines = await recentLogLines(fileSystem as FileSystem, [PUSH_LOG, ROUTE_LOG], count);
    return lines.map((line: string) => formatLogLine(line)).filter((line: string | undefined) => line !== undefined);
  }

  async install(out: (text: string) => void) {
    const t = words(this.lang);
    if (this.state.installed) {
      out(`${t.alreadyInstalled}\n`);
      return 0;
    }
    for (const [title, rows] of t.installSteps) out(`\n${title} ${t.simulated}\n${rows.join('\n')}\n`);
    this.state.installed = true;
    await this.writeGatorFiles();
    out(`\n${t.installDone}\n`);
    return 0;
  }

  async allowAdd(args: readonly string[], out: (text: string) => void) {
    const t = words(this.lang);
    if (!this.state.installed) {
      out(`${t.needInstall}\n`);
      return 1;
    }
    const [verb, repository, glob, rule, flag, note, ...rest] = args;
    if (verb !== 'add' || repository === undefined || glob === undefined || rule === undefined || (flag !== undefined && (flag !== '-m' || note === undefined)) || rest.length > 0) {
      out(`${t.allowUsage}\n`);
      return 2;
    }
    const line = `${repository} ${glob} ${rule}`;
    if (!/^github\.com\/[^/\s]+\/[^/\s]+$/i.test(repository) || !/^(kw:|secret:)/.test(rule) || !parseAllowList(line, repository).ok) {
      out(`${t.allowBad}\n`);
      return 2;
    }
    const file = `${CONFIG_DIR}/allow`;
    const current = (await this.readText(file)) ?? '';
    if (!current.split('\n').includes(line)) {
      const comment = note === undefined ? '' : `# ${localTimestamp(new Date(this.now())).slice(0, 10)} ${note}\n`;
      await this.writeText(file, `${current}${comment}${line}\n`);
    }
    out(`${t.allowWritten(line)}\n${t.allowActivate.join('\n')}\n`);
    return 0;
  }

  async doctor(out: (text: string) => void) {
    const t = words(this.lang);
    if (!this.state.installed) {
      out(`${t.needInstall}\n`);
      return 1;
    }
    const parsed = parseConfig((await this.readText(`${CONFIG_DIR}/config`)) ?? '');
    const wanted = parsed.ok ? formatIdentity(parsed.config.identity) : '';
    const rows = [`✓ ${t.doctor.insteadOf}`, `✓ ${t.doctor.links}`];
    let failed = false;
    for (const name of await this.listDir(HOME)) {
      const repo = this.repo(`${HOME}/${name}`);
      const remotes = await tryRead(() => git.listRemotes({ ...repo }));
      if (remotes === undefined || !remotes.some((r: { url: string }) => r.url.includes('github.com'))) continue;
      const actual = formatIdentity(await this.identityFor(repo));
      failed ||= actual !== wanted;
      rows.push(`${actual === wanted ? '✓' : '✗'} ${t.doctor.identity(`~/${name}`, actual === wanted, actual)}`);
    }
    out(`${rows.join('\n')}\n${failed ? t.doctor.failed : t.doctor.clean}\n`);
    return failed ? 1 : 0;
  }

  /** 界面用的只读快照 */
  async snapshot() {
    const local = [];
    for (const name of await this.listDir(HOME)) {
      const repo = this.repo(`${HOME}/${name}`);
      const branch = await tryRead(() => git.currentBranch({ ...repo }));
      if (branch === undefined || branch === null) continue;
      local.push({ path: `~/${name}`, branch, commits: await this.commitsOf(repo, branch) });
    }
    const github = [];
    for (const item of await this.githubRepos()) {
      github.push({ name: item.name, visibility: item.visibility, commits: await this.commitsOf(item.repo, 'main') });
    }
    return {
      installed: this.state.installed,
      scenario: this.state.scenario,
      accounts: words(this.lang).accounts(this.state.installed),
      local,
      github,
      log: this.state.installed ? await this.logLines(20) : [],
    };
  }

  private async commitsOf(repo: RepoAt, ref: string) {
    const tip = await tryRead(() => git.resolveRef({ ...repo, ref }));
    if (tip === undefined) return [];
    return (await walkCommits(repo, [tip])).slice(0, 8).map(({ oid, commit }) => ({
      oid: oid.slice(0, 7),
      message: commit.message.split('\n')[0],
      author: `${commit.author.name} <${commit.author.email}>`,
    }));
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onPush(listener: (event: PushEvent) => void) {
    this.pushListeners.add(listener);
    return () => this.pushListeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener();
  }

  private emitPush(event: PushEvent) {
    for (const listener of this.pushListeners) listener(event);
  }

  async save() {
    await this.writeText(STATE_FILE, JSON.stringify(this.state));
  }

  // ---- 文件小工具（LightningFS 与 node:fs 的 promises 接口共有的子集） ----
  async readText(path: string, fs: Fs = this.fs): Promise<string | undefined> {
    try {
      return await fs.promises.readFile(path, { encoding: 'utf8' });
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async writeText(path: string, text: string, fs: Fs = this.fs) {
    await this.mkdirp(path.slice(0, path.lastIndexOf('/')) || '/', fs);
    await fs.promises.writeFile(path, text, { encoding: 'utf8' });
  }

  async mkdirp(path: string, fs: Fs = this.fs) {
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
      current += `/${part}`;
      try {
        await fs.promises.mkdir(current);
      } catch (error) {
        if ((error as { code?: string }).code !== 'EEXIST') throw error;
      }
    }
  }

  async stat(path: string) {
    try {
      return await this.fs.promises.stat(path);
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async listDir(path: string): Promise<string[]> {
    const names: string[] = await this.fs.promises.readdir(path);
    return names.sort();
  }
}

function gitconfigText(state: State): string {
  const rewrite = state.installed
    ? '[url "gitgator::https://github.com/"]\n\tpushInsteadOf = https://github.com/\n\tpushInsteadOf = git@github.com:\n\tpushInsteadOf = ssh://git@github.com/\n\tpushInsteadOf = git://github.com/\n'
    : '';
  return `[user]\n\tname = ${state.user.name}\n\temail = ${state.user.email}\n${rewrite}`;
}

function short(oid: string | undefined) {
  return oid === undefined ? '0000000' : oid.slice(0, 7);
}

/** 2026-12-07T10:00:00+0800（同 gitGator 日志的 ts） */
export function localTimestamp(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.trunc(offset / 60))}${pad(offset % 60)}`;
}
