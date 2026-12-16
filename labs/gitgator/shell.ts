// 终端里的 shell：分词（引号、&&、> 与 >>）后分派到文件命令、git 子集与 gitgator 子集。输出经 out 回调，换行用 \n。
import * as git from 'isomorphic-git';
import { HOME, type Machine } from './machine.ts';
import { tryRead, walkCommits } from './git.ts';
import { words } from './locale.ts';

type Out = (text: string) => void;
const REBASE_EXEC = 'git commit --amend --no-edit --reset-author';

/** 引号内原样；&& 与 > >> 单独成词（带 op 标记） */
export function tokenize(line: string): { word: string; op: boolean }[] {
  const tokens: { word: string; op: boolean }[] = [];
  let current = '';
  let quote = '';
  let pending = false;
  const flush = () => {
    if (pending) tokens.push({ word: current, op: false });
    current = '';
    pending = false;
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quote !== '') {
      if (ch === quote) quote = '';
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      pending = true;
    } else if (/\s/.test(ch)) flush();
    else if (line.startsWith('&&', i)) {
      flush();
      tokens.push({ word: '&&', op: true });
      i++;
    } else if (ch === '>') {
      flush();
      const append = line[i + 1] === '>';
      tokens.push({ word: append ? '>>' : '>', op: true });
      if (append) i++;
    } else {
      current += ch;
      pending = true;
    }
  }
  if (quote !== '') throw new Error('unterminated quote');
  flush();
  return tokens;
}

export class Shell {
  machine: Machine;
  constructor(machine: Machine) {
    this.machine = machine;
  }

  get cwd() {
    return this.machine.state.cwd;
  }

  prompt() {
    const where = this.cwd === HOME ? '~' : this.cwd.replace(HOME, '~');
    return `you@mac ${where} % `;
  }

  /** 执行一行；&& 前一条失败就停 */
  async run(line: string, out: Out): Promise<number> {
    let tokens;
    try {
      tokens = tokenize(line);
    } catch {
      out('zsh: unmatched quote\n');
      return 1;
    }
    const commands: { word: string; op: boolean }[][] = [[]];
    for (const token of tokens) {
      if (token.op && token.word === '&&') commands.push([]);
      else (commands.at(-1) as { word: string; op: boolean }[]).push(token);
    }
    let code = 0;
    for (const command of commands) {
      if (command.length === 0) continue;
      try {
        code = await this.runOne(command, out);
      } catch (error) {
        out(`error: ${error instanceof Error ? error.message : String(error)}\n`);
        code = 1;
      }
      await this.machine.save();
      if (code !== 0) break;
    }
    this.machine.emit();
    return code;
  }

  private async runOne(tokens: { word: string; op: boolean }[], out: Out): Promise<number> {
    const redirect = tokens.findIndex((t) => t.op);
    // 和 zsh 一样，重定向可以写在参数中间：echo >> file text
    const args = tokens.filter((_, i) => redirect === -1 || (i !== redirect && i !== redirect + 1)).map((t) => t.word);
    if (redirect !== -1) {
      const target = tokens[redirect + 1]?.word;
      if (target === undefined) {
        out('zsh: parse error near `\\n\'\n');
        return 1;
      }
      let captured = '';
      const code = await this.dispatch(args, (text) => {
        captured += text;
      });
      const path = this.resolve(target);
      const before = tokens[redirect]?.word === '>>' ? ((await this.machine.readText(path)) ?? '') : '';
      await this.machine.writeText(path, before + captured);
      return code;
    }
    return this.dispatch(args, out);
  }

  private async dispatch(args: string[], out: Out): Promise<number> {
    const [name, ...rest] = args;
    const t = words(this.machine.lang);
    switch (name) {
      case 'help':
        out(`${t.help.join('\n')}\n`);
        return 0;
      case 'pwd':
        out(`${this.cwd}\n`);
        return 0;
      case 'echo':
        out(`${rest.join(' ')}\n`);
        return 0;
      case 'cd':
        return this.cd(rest[0], out);
      case 'ls':
        return this.ls(rest, out);
      case 'cat':
        return this.cat(rest, out);
      case 'git':
        return this.git(rest, out);
      case 'gitgator':
        return this.gitgator(rest, out);
      default:
        out(`${t.unknownCommand(name ?? '')}\n`);
        return 127;
    }
  }

  resolve(path: string): string {
    const absolute = path.startsWith('/') ? path : path === '~' || path.startsWith('~/') ? HOME + path.slice(1) : `${this.cwd}/${path}`;
    const parts: string[] = [];
    for (const part of absolute.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') parts.pop();
      else parts.push(part);
    }
    return `/${parts.join('/')}`;
  }

  private async cd(path: string | undefined, out: Out) {
    const target = this.resolve(path ?? '~');
    const stat = await this.machine.stat(target);
    if (stat === undefined || !stat.isDirectory()) {
      out(`cd: no such file or directory: ${path}\n`);
      return 1;
    }
    this.machine.state.cwd = target;
    return 0;
  }

  private async ls(args: string[], out: Out) {
    const all = args.includes('-a') || args.includes('-la');
    const target = this.resolve(args.find((a) => !a.startsWith('-')) ?? '.');
    const stat = await this.machine.stat(target);
    if (stat === undefined) {
      out(`ls: ${target}: No such file or directory\n`);
      return 1;
    }
    if (!stat.isDirectory()) {
      out(`${target.split('/').at(-1)}\n`);
      return 0;
    }
    const names = (await this.machine.listDir(target)).filter((n) => all || !n.startsWith('.'));
    if (names.length > 0) out(`${names.join('  ')}\n`);
    return 0;
  }

  private async cat(args: string[], out: Out) {
    let code = 0;
    for (const arg of args) {
      const text = await this.machine.readText(this.resolve(arg)).catch(() => undefined);
      if (text === undefined) {
        out(`cat: ${arg}: No such file or directory\n`);
        code = 1;
      } else out(text);
    }
    return code;
  }

  /** 当前目录往上找含 .git 的仓根 */
  private async repoRoot(): Promise<string | undefined> {
    let dir = this.cwd;
    while (dir.startsWith(HOME) && dir.length >= HOME.length) {
      if (await this.machine.stat(`${dir}/.git`)) return dir;
      dir = dir.slice(0, dir.lastIndexOf('/'));
    }
    return undefined;
  }

  private async git(args: string[], out: Out): Promise<number> {
    const [sub, ...rest] = args;
    const m = this.machine;
    if (sub === 'config') return this.gitConfig(rest, out);
    if (sub === 'init') {
      const dir = rest[0] === undefined ? this.cwd : this.resolve(rest[0]);
      await m.mkdirp(dir);
      await git.init({ fs: m.fs, dir, defaultBranch: 'main' });
      out(`Initialized empty Git repository in ${dir}/.git/\n`);
      return 0;
    }
    const root = await this.repoRoot();
    if (root === undefined) {
      out(`${words(m.lang).notRepo}\n`);
      return 128;
    }
    const repo = m.repo(root);
    switch (sub) {
      case 'add':
        return this.gitAdd(root, rest, out);
      case 'commit':
        return this.gitCommit(root, rest, out);
      case 'status':
        return this.gitStatus(root, out);
      case 'log': {
        const tip = await tryRead(() => git.resolveRef({ ...repo, ref: 'HEAD' }));
        if (tip === undefined) {
          out("fatal: your current branch 'main' does not have any commits yet\n");
          return 128;
        }
        const oneline = rest.includes('--oneline');
        for (const { oid, commit } of await walkCommits(repo, [tip])) {
          if (oneline) out(`${oid.slice(0, 7)} ${commit.message.split('\n')[0]}\n`);
          else {
            const date = new Date(commit.author.timestamp * 1000).toUTCString();
            out(`commit ${oid}\nAuthor: ${commit.author.name} <${commit.author.email}>\nDate:   ${date}\n\n    ${commit.message.trim().split('\n').join('\n    ')}\n\n`);
          }
        }
        return 0;
      }
      case 'remote': {
        if (rest[0] === 'add' && rest[1] !== undefined && rest[2] !== undefined) {
          await git.addRemote({ ...repo, remote: rest[1], url: rest[2] });
          return 0;
        }
        for (const r of await git.listRemotes({ ...repo })) {
          out(rest.includes('-v') ? `${r.remote}\t${r.url} (fetch)\n${r.remote}\t${r.url} (push)\n` : `${r.remote}\n`);
        }
        return 0;
      }
      case 'push': {
        const positional = rest.filter((a) => !a.startsWith('-'));
        const branch = positional[1] ?? (await git.currentBranch({ ...repo })) ?? 'main';
        return m.push(root, positional[0] ?? 'origin', branch, out);
      }
      case 'rebase':
        return this.gitRebase(root, rest, out);
      default:
        out(`git: '${sub ?? ''}' is not a git command in this lab. See 'help'.\n`);
        return 1;
    }
  }

  private async gitConfig(args: string[], out: Out) {
    const m = this.machine;
    const global = args.includes('--global');
    const [key, value] = args.filter((a) => a !== '--global');
    if (key === undefined) {
      out('usage: git config [--global] <name> [<value>]\n');
      return 129;
    }
    const root = global ? undefined : await this.repoRoot();
    if (value === undefined) {
      const found = root === undefined ? undefined : await tryRead(() => git.getConfig({ ...m.repo(root), path: key }));
      const fallback = key === 'user.name' ? m.state.user.name : key === 'user.email' ? m.state.user.email : undefined;
      const shown = found ?? fallback;
      if (shown === undefined) return 1;
      out(`${shown}\n`);
      return 0;
    }
    if (root !== undefined) await git.setConfig({ ...m.repo(root), path: key, value });
    else if (key === 'user.name' || key === 'user.email') await m.setUser(key === 'user.name' ? 'name' : 'email', value);
    else {
      out(`error: this lab only stores user.name / user.email globally\n`);
      return 1;
    }
    return 0;
  }

  private async gitAdd(root: string, paths: string[], out: Out) {
    const repo = this.machine.repo(root);
    if (paths.length === 0) {
      out('Nothing specified, nothing added.\n');
      return 0;
    }
    const matrix = await git.statusMatrix({ ...repo });
    const prefix = this.cwd === root ? '' : `${this.cwd.slice(root.length + 1)}/`;
    for (const path of paths) {
      const wanted = path === '.' || path === '-A' ? prefix : `${prefix}${path}`.replace(/\/$/, '');
      const rows = matrix.filter(([file]) => wanted === '' || file === wanted || file.startsWith(`${wanted}/`));
      if (rows.length === 0) {
        out(`fatal: pathspec '${path}' did not match any files\n`);
        return 128;
      }
      for (const [file, , workdir] of rows) {
        if (workdir === 0) await git.remove({ ...repo, filepath: file });
        else await git.add({ ...repo, filepath: file });
      }
    }
    return 0;
  }

  private async gitCommit(root: string, args: string[], out: Out) {
    const m = this.machine;
    const repo = m.repo(root);
    let message: string | undefined;
    let author: { name: string; email: string } | undefined;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i] as string;
      if (arg === '-m' || arg === '-qm') message = args[++i];
      else if (arg.startsWith('--author=')) {
        const match = /^(.+?) <([^>]+)>$/.exec(arg.slice('--author='.length));
        if (match === null) {
          out('fatal: --author must look like "Name <email>"\n');
          return 128;
        }
        author = { name: match[1] as string, email: match[2] as string };
      }
    }
    if (message === undefined) {
      out('error: this lab needs -m "<message>"\n');
      return 1;
    }
    // statusMatrix：index 与 HEAD 相同只有 (1,1) 与 (0,0) 两种
    const matrix = await git.statusMatrix({ ...repo });
    const staged = matrix.filter(([, head, , stage]) => !(head === stage && stage <= 1));
    if (staged.length === 0 && !args.includes('--allow-empty')) {
      out('nothing to commit, working tree clean\n');
      return 1;
    }
    const committer = await m.identityFor(repo);
    const stamp = (who: { name: string; email: string }) => ({ ...who, timestamp: Math.floor(m.now() / 1000), timezoneOffset: 0 });
    const oid = await git.commit({ ...repo, message, author: stamp(author ?? committer), committer: stamp(committer) });
    const branch = (await git.currentBranch({ ...repo })) ?? 'main';
    if (!args.includes('-q') && !args.includes('-qm')) out(`[${branch} ${oid.slice(0, 7)}] ${message}\n`);
    return 0;
  }

  private async gitStatus(root: string, out: Out) {
    const repo = this.machine.repo(root);
    const branch = (await git.currentBranch({ ...repo })) ?? 'main';
    out(`On branch ${branch}\n`);
    const head = await tryRead(() => git.resolveRef({ ...repo, ref: branch }));
    const upstream = await tryRead(() => git.resolveRef({ ...repo, ref: `refs/remotes/origin/${branch}` }));
    if (head !== undefined && upstream !== undefined && head !== upstream) {
      const stop = new Set((await walkCommits(repo, [upstream])).map((c) => c.oid));
      const ahead = (await walkCommits(repo, [head], stop)).length;
      out(`Your branch is ahead of 'origin/${branch}' by ${ahead} commit${ahead === 1 ? '' : 's'}.\n  (use "git push" to publish your local commits)\n`);
    }
    const matrix = await git.statusMatrix({ ...repo });
    const stagedRows = [];
    const unstaged = [];
    const untracked = [];
    for (const [file, h, w, s] of matrix) {
      if (h === 0 && w === 2 && s === 0) untracked.push(file);
      if (!(h === s && s <= 1)) stagedRows.push(`\t${h === 0 ? 'new file' : s === 0 ? 'deleted' : 'modified'}:   ${file}`);
      if (s === 3 || (s === 1 && w !== 1) || (s === 2 && w === 0)) unstaged.push(`\t${w === 0 ? 'deleted' : 'modified'}:   ${file}`);
    }
    if (stagedRows.length > 0) out(`Changes to be committed:\n${stagedRows.join('\n')}\n`);
    if (unstaged.length > 0) out(`Changes not staged for commit:\n${unstaged.join('\n')}\n`);
    if (untracked.length > 0) out(`Untracked files:\n${untracked.map((f: string) => `\t${f}`).join('\n')}\n`);
    if (stagedRows.length + unstaged.length + untracked.length === 0) out('nothing to commit, working tree clean\n');
    return 0;
  }

  /** 只支持拒绝输出给的那一种：git rebase -r --exec "git commit --amend --no-edit --reset-author" <基点>，线性历史 */
  private async gitRebase(root: string, args: string[], out: Out) {
    const m = this.machine;
    const repo = m.repo(root);
    const execAt = args.indexOf('--exec');
    const base = args.at(-1);
    if (!args.includes('-r') || execAt === -1 || args[execAt + 1] !== REBASE_EXEC || base === undefined || args.length !== 4) {
      out(`${words(m.lang).rebaseOnly}\n`);
      return 1;
    }
    const branch = (await git.currentBranch({ ...repo })) ?? 'main';
    const baseOid =
      (await tryRead(() => git.resolveRef({ ...repo, ref: base }))) ??
      (/^[0-9a-f]{4,40}$/.test(base) ? await tryRead(() => git.expandOid({ ...repo, oid: base })) : undefined);
    if (baseOid === undefined) {
      out(`fatal: invalid upstream '${base}'\n`);
      return 128;
    }
    const head = await git.resolveRef({ ...repo, ref: branch });
    const stop = new Set((await walkCommits(repo, [baseOid])).map((c) => c.oid));
    const todo = (await walkCommits(repo, [head], stop)).reverse();
    if (todo.some(({ commit }) => commit.parent.length !== 1)) {
      out(`${words(m.lang).rebaseOnly}\n`);
      return 1;
    }
    const who = await m.identityFor(repo);
    let parent = baseOid;
    for (const { commit } of todo) {
      out(`Executing: ${REBASE_EXEC}\n`);
      const stamp = { ...who, timestamp: Math.floor(m.now() / 1000), timezoneOffset: 0 };
      parent = await git.writeCommit({ ...repo, commit: { message: commit.message, tree: commit.tree, parent: [parent], author: stamp, committer: stamp } });
    }
    await git.writeRef({ ...repo, ref: `refs/heads/${branch}`, value: parent, force: true });
    out(`Successfully rebased and updated refs/heads/${branch}.\n`);
    return 0;
  }

  private async gitgator(args: string[], out: Out) {
    const m = this.machine;
    const [sub, ...rest] = args;
    switch (sub) {
      case 'install':
        return m.install(out);
      case 'allow':
        return m.allowAdd(rest, out);
      case 'doctor':
        return m.doctor(out);
      case 'log': {
        if (!m.state.installed) {
          out(`${words(m.lang).needInstall}\n`);
          return 1;
        }
        out(`${words(m.lang).logFiles}\n`);
        for (const line of await m.logLines(rest[0] === undefined ? 20 : Number(rest[0]) || 20)) out(`${line}\n`);
        return 0;
      }
      default:
        out('usage: gitgator install | log [n] | allow add <repo> <path-glob> <rule> | doctor\n');
        return 2;
    }
  }
}
