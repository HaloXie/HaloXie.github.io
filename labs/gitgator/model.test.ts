// 5 个场景端到端：node:fs 代替 LightningFS，引擎、isomorphic-git 与 vendor/ 里的 gitGator 判据和浏览器里是同一份。
// 先跑 GITGATOR_SRC=<钉住版本的 gitGator 源码> node labs/gitgator/build.ts 生成 vendor/。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { PromiseFsClient } from 'isomorphic-git';
import { Machine, type ScenarioId } from './machine.ts';
import { Shell } from './shell.ts';
import { ENTRIES, MODULES, compile, pinnedVersion, vendor } from './build.ts';
import { pickLang } from './locale.ts';

const root = mkdtempSync(path.join(tmpdir(), 'gitgator-lab-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

/** 把绝对路径挂到临时目录下：isomorphic-git 与引擎只用到这些方法 */
function nodeFs(name: string, wipe: boolean) {
  const base = path.join(root, name);
  if (wipe) rmSync(base, { recursive: true, force: true });
  mkdirSync(base, { recursive: true });
  const at = (p: string) => path.join(base, p);
  const methods = ['readFile', 'writeFile', 'unlink', 'readdir', 'mkdir', 'rmdir', 'stat', 'lstat', 'readlink', 'chmod'] as const;
  const promises: Record<string, unknown> = Object.fromEntries(methods.map((m) => [m, async (p: string, ...rest: unknown[]) => await (fsp[m] as Function)(at(p), ...rest)]));
  promises.symlink = (target: string, p: string) => fsp.symlink(target, at(p));
  return { promises } as unknown as PromiseFsClient;
}

async function session(scenario: ScenarioId, lang: 'zh' | 'en' = 'zh') {
  let clock = Date.parse('2026-12-16T10:00:00Z');
  const machine = new Machine({ openFs: nodeFs, lang, now: () => (clock += 1000) });
  await machine.load(scenario);
  const shell = new Shell(machine);
  const pushes: string[] = [];
  machine.onPush((event) => pushes.push(event.verdict));
  const run = async (line: string) => {
    let text = '';
    const code = await shell.run(line, (chunk) => {
      text += chunk;
    });
    return { code, text };
  };
  return { machine, run, pushes };
}

test('vendor build: pinned version from products.yml, refuses a missing file or another version', async () => {
  assert.equal(pinnedVersion('- id: other\n  version: 1.0.0\n- id: gitgator\n  name: gitGator\n  version: 0.2.1\n'), 'v0.2.1');
  assert.throws(() => pinnedVersion('- id: other\n  version: 1.0.0\n'), /no version for id: gitgator/);
  const src = path.join(root, 'fake-gitgator');
  await assert.rejects(vendor(src, path.join(root, 'out'), 'v0.2.1'), /missing src\/domain\/routing\.ts/);
  for (const entry of ENTRIES) {
    mkdirSync(path.dirname(path.join(src, 'src', entry)), { recursive: true });
    writeFileSync(path.join(src, 'src', entry), '');
  }
  writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}');
  await assert.rejects(vendor(src, path.join(root, 'out'), 'v0.2.1'), /GITGATOR_SRC is v0\.3\.0, _data\/products\.yml pins v0\.2\.1/);
  writeFileSync(path.join(src, 'package.json'), '{"version":"0.2.1"}');
  writeFileSync(path.join(src, 'src', 'domain/scan/byte-text.ts'), 'export function toByteText() {}\nexport const newHelper = 1;\n');
  await assert.rejects(vendor(src, path.join(root, 'out'), 'v0.2.1'), /labs\/gitgator\/byte-text\.ts lacks exports of the gitGator version: newHelper/);
  // 真 vendor/ 里的 byte-text 来自 lab 版，不含 Node 导入
  const vendored = readFileSync(new URL('./vendor/domain/scan/byte-text.mjs', import.meta.url), 'utf8');
  assert.match(vendored, /labs\/gitgator\/byte-text\.ts \(browser build replacing src\/domain\/scan\/byte-text\.ts\)/);
  assert.doesNotMatch(vendored, /from 'node:/);
});

const github = async (machine: Machine, slug: string) => (await machine.snapshot()).github.find((r) => r.name === slug)?.commits.map((c) => c.message);

test('browser modules are rebuilt from the TypeScript sources', () => {
  for (const name of MODULES) {
    const published = readFileSync(new URL(`./${name}.mjs`, import.meta.url), 'utf8');
    const source = readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8');
    assert.equal(published, compile(name, source, stripTypeScriptTypes), `run node labs/gitgator/build.ts (${name})`);
  }
});

test('1 clean commit: allowed and forwarded to GitHub', async () => {
  const { machine, run, pushes } = await session('clean');
  const result = await run('git add notes.md && git commit -m "add notes" && git push');
  assert.equal(result.code, 0, result.text);
  assert.match(result.text, /To https:\/\/github\.com\/halo\/demo\.git\n {3}[0-9a-f]{7}\.\.[0-9a-f]{7}  main -> main\n$/);
  assert.deepEqual(pushes, ['allow']);
  assert.deepEqual(await github(machine, 'halo/demo'), ['add notes', 'initial commit']);
  assert.match((await run('gitgator log')).text, /gateway allow halo\/demo  forward=ok  commits=1\n/);
});

// 样本密钥不写进仓（待定，见 sample.ts）：本地跑场景 2 时 export GITGATOR_LAB_AWS_SAMPLE=<AWS 文档里的示例 key>
const SAMPLE = process.env.GITGATOR_LAB_AWS_SAMPLE;
const needsSample = { skip: SAMPLE === undefined ? 'set GITGATOR_LAB_AWS_SAMPLE to an AWS example access key' : false };

test('redirect can sit before the words, as in zsh', async () => {
  const { run } = await session('clean');
  await run('echo >> notes.md - one more line');
  assert.equal((await run('cat notes.md')).text, '# Notes\n\n- The gateway scans every push.\n- one more line\n');
});

test('2 AWS key: refused with the scan report, GitHub untouched', needsSample, async () => {
  const { machine, run, pushes } = await session('secret');
  await run(`echo >> config/prod.env AWS_ACCESS_KEY_ID=${String(SAMPLE)}`);
  const result = await run('git add . && git commit -m "add prod config" && git push');
  assert.equal(result.code, 1);
  assert.match(
    result.text,
    /^\[main [0-9a-f]{7}\] add prod config\n\n\[gitgator\] 拒绝：拦截：推往 github\.com\/halo\/demo 的内容命中 1 处敏感规则\n {2}仓可见性：公开\n {2}config\/prod\.env \([0-9a-f]{8}\):2 {2}secret:aws {2}AKIA[0-9A-Z]{2}\*\*\*\n\n {2}确认是误报：在你的仓里跑下面的命令登记（会显示差异并给出 activate 命令），或改内容后重推\n {4}gitgator allow add github\.com\/halo\/demo config\/prod\.env secret:aws\n\nerror: failed to push some refs to 'https:\/\/github\.com\/halo\/demo\.git'\n$/,
  );
  assert.deepEqual(pushes, ['deny']);
  assert.deepEqual(await github(machine, 'halo/demo'), ['initial commit']);
  assert.match((await run('gitgator log')).text, /gateway deny  halo\/demo  stage=scan  commits=1  hits=1 \(secret:aws config\/prod\.env \([0-9a-f]{8}\):2\)/);
});

test('3 false positive: refused, allow add, then allowed', async () => {
  const { machine, run, pushes } = await session('false-positive');
  const first = await run('git add NOTICE && git commit -m notice && git push');
  assert.equal(first.code, 1);
  assert.match(first.text, /\n {2}NOTICE \([0-9a-f]{8}\):1 {2}kw:acme-corp {2}acme-corp\n/);
  assert.match(first.text, /\n {4}gitgator allow add github\.com\/halo\/demo NOTICE kw:acme-corp\n/);
  const allow = await run('gitgator allow add github.com/halo/demo NOTICE kw:acme-corp');
  assert.equal(allow.code, 0, allow.text);
  assert.equal((await run('git push')).code, 0);
  assert.deepEqual(pushes, ['deny', 'allow']);
  assert.deepEqual(await github(machine, 'halo/demo'), ['notice', 'initial commit']);
});

test('4 wrong identity: refused, rebase with the printed command, then allowed', async () => {
  const { machine, run, pushes } = await session('identity');
  const first = await run('git push');
  assert.equal(first.code, 1);
  assert.match(
    first.text,
    /^\n\[gitgator\] 拒绝：refs\/heads\/main 有提交的 author \/ committer 不是 Halo <halo@users\.noreply\.github\.com>：\n[0-9a-f]{7} \| Halo <halo@work\.example> \| Halo <halo@work\.example>\n {2}修正：git config user\.name \/ user\.email 设好后 git rebase -r --exec "git commit --amend --no-edit --reset-author" <基点>\n\n/,
  );
  await run('git config --global user.email halo@users.noreply.github.com');
  const rebase = await run('git rebase -r --exec "git commit --amend --no-edit --reset-author" origin/main');
  assert.equal(rebase.code, 0, rebase.text);
  const second = await run('git push');
  assert.equal(second.code, 0, second.text);
  assert.deepEqual(pushes, ['deny', 'allow']);
  assert.deepEqual(await github(machine, 'halo/demo'), ['fix typo', 'initial commit']);
});

test('5 repo outside owners: refused by the helper before the gateway', async () => {
  const { machine, run, pushes } = await session('owners');
  const result = await run('git push');
  assert.equal(result.code, 1);
  assert.equal(
    result.text,
    "\n[gitgator] 拒绝：acme-corp 不在 owners：gitGator 只经网关写 owners 里的 GitHub 仓；要写它的仓就在 ~/.config/gitgator/config 的 owners 加上它\n\nerror: failed to push some refs to 'https://github.com/acme-corp/sdk.git'\n",
  );
  assert.deepEqual(pushes, ['deny']);
  assert.deepEqual(await github(machine, 'acme-corp/sdk'), ['initial commit']);
  assert.match((await run('gitgator log')).text, /refuse\s+acme-corp\/sdk  acme-corp 不在 owners/);
});

test('page language: ?lang= wins, otherwise the /en/ path', () => {
  assert.equal(pickLang('', '/en/labs/gitgator/'), 'en');
  assert.equal(pickLang('', '/labs/gitgator/'), 'zh');
  assert.equal(pickLang('?lang=en', '/labs/gitgator/'), 'en');
  assert.equal(pickLang('?lang=zh', '/en/labs/gitgator/'), 'zh');
});

test('English page: refusal text comes from the English catalog', async () => {
  const { run } = await session('owners', 'en');
  assert.match((await run('git push')).text, /^\n\[gitgator\] refused: acme-corp is not in owners: /);
});

test('from install: a key goes straight through before install, is refused after', needsSample, async () => {
  const { machine, run, pushes } = await session('install');
  await run(`echo >> config/prod.env AWS_ACCESS_KEY_ID=${String(SAMPLE)}`);
  assert.equal((await run('git add . && git commit -m "add prod config" && git push')).code, 0);
  assert.deepEqual(await github(machine, 'halo/demo'), ['add prod config', 'initial commit']);
  assert.equal((await run('gitgator install')).code, 0);
  await run('echo "AWS_SECRET_REGION=eu-west-1" >> config/prod.env');
  await run('cat config/prod.env > config/copy.env');
  const after = await run('git add . && git commit -m "copy config" && git push');
  assert.equal(after.code, 1);
  assert.match(after.text, /config\/copy\.env \([0-9a-f]{8}\):2 {2}secret:aws/);
  assert.doesNotMatch(after.text, /config\/prod\.env/, 'lines already on GitHub are not reported');
  assert.deepEqual(pushes, ['allow', 'deny']);
});
