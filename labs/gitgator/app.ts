// 页面接线：任务卡（先猜再做）、xterm 终端行编辑、右侧「这台机器」面板。样式只在 style.css，这里只切 class 与文字。
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import LightningFS from '@isomorphic-git/lightning-fs';
import { Machine, SCENARIOS, type ScenarioId } from './machine.ts';
import { Shell } from './shell.ts';
import { pickLang, words } from './locale.ts';
import { AWS_SAMPLE } from './sample.ts';

const lang = pickLang(location.search, document.documentElement.lang);
const t = words(lang);
document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
document.title = t.title;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const lab = document.querySelector('.lab') as HTMLElement;
// 与 style.css 的 @container lab (max-width: 800px) 同一断点：窄时终端是标签之一
const narrow = () => document.body.clientWidth <= 800;
const css = (name: string) => getComputedStyle(document.body).getPropertyValue(name).trim();
const el = (tag: string, cls: string, text = '') => {
  const node = document.createElement(tag);
  if (cls !== '') node.className = cls;
  node.textContent = text;
  return node;
};

// 样本密钥未定（sample.ts 空位）时由访客自己粘：命令停在等号后
const KEY_CHIP = AWS_SAMPLE === undefined ? ['echo >> config/prod.env AWS_ACCESS_KEY_ID='] : [];
const needsKey = (id: ScenarioId) => AWS_SAMPLE === undefined && (id === 'secret' || id === 'install');

const CHIPS: Record<ScenarioId, string[]> = {
  clean: ['git status', 'git add notes.md && git commit -m "add notes" && git push'],
  secret: [...KEY_CHIP, 'cat config/prod.env', 'git add . && git commit -m "add prod config" && git push'],
  'false-positive': ['git add NOTICE && git commit -m notice && git push', 'gitgator allow add github.com/halo/demo NOTICE kw:acme-corp', 'git push'],
  identity: ['git log', 'git push', 'git config --global user.email halo@users.noreply.github.com', 'git rebase -r --exec "git commit --amend --no-edit --reset-author" origin/main'],
  owners: ['git remote -v', 'git push'],
  install: [...KEY_CHIP, 'git add . && git commit -m "add prod config" && git push', 'gitgator install', 'cat config/prod.env > config/copy.env && git add . && git commit -m "copy config" && git push'],
};

// 同名库只建一个实例：多个实例会互抢 IndexedDB 锁；清空走 init(wipe)
const volumes = new Map<string, LightningFS>();
const openFs = (name: string, wipe: boolean) => {
  let fs = volumes.get(name);
  if (fs === undefined) volumes.set(name, (fs = new LightningFS(name, { wipe })));
  else if (wipe) fs.init(name, { wipe: true });
  return fs;
};
const machine = new Machine({ lang, openFs });
const shell = new Shell(machine);
const termTheme = () => ({ background: css('--code-bg'), foreground: css('--code-ink'), cursor: css('--code-ink'), selectionBackground: css('--accent-soft') });
// Base 等宽字体不含中文：末尾补本机可能装的 CJK 等宽字体，让回退字宽贴近两格
const term = new Terminal({
  fontSize: 13,
  cursorBlink: true,
  convertEol: false,
  scrollback: 2000,
  fontFamily: `${css('--font-mono')}, "Sarasa Mono SC", "Noto Sans Mono CJK SC", monospace`,
  theme: termTheme(),
  allowProposedApi: true, // term.unicode 仍是 proposed API
});
term.loadAddon(new Unicode11Addon());
term.unicode.activeVersion = '11';
// 明暗切换由 theme-bridge.js 写 <html data-bs-theme>，xterm 的颜色要跟着重取
new MutationObserver(() => (term.options.theme = termTheme())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
const fit = new FitAddon();
term.loadAddon(fit);
term.open($('terminal'));

let line = '';
let busy = false;
let guess: 'allow' | 'deny' | undefined;
let firstVerdict: 'allow' | 'deny' | undefined;
const history: string[] = [];
let historyAt = 0;

const write = (text: string) => term.write(text.replaceAll('\n', '\r\n'));
const width = (text: string) => [...text].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1), 0);
const erase = (text: string) => {
  const n = width(text);
  if (n > 0) term.write('\b'.repeat(n) + ' '.repeat(n) + '\b'.repeat(n));
};
const setLine = (text: string) => {
  erase(line);
  line = text;
  term.write(text);
};
const prompt = () => term.write(`\r\n${shell.prompt()}`);

async function submit() {
  const command = line.trim();
  line = '';
  term.write('\r\n');
  if (command !== '') {
    history.push(command);
    historyAt = history.length;
    busy = true;
    if (command === 'clear') term.clear();
    else await shell.run(command, write);
    busy = false;
  }
  term.write(shell.prompt());
}

term.onData((data: string) => {
  if (busy || guess === undefined) return;
  if (data.startsWith('\x1b')) {
    if (data === '\x1b[A' && historyAt > 0) setLine(history[--historyAt] as string);
    if (data === '\x1b[B') setLine(historyAt < history.length - 1 ? (history[++historyAt] as string) : ((historyAt = history.length), ''));
    return;
  }
  for (const ch of data) {
    if (ch === '\r') void submit();
    else if (ch === '\x7f') {
      const last = [...line].at(-1);
      if (last !== undefined) {
        erase(last);
        line = [...line].slice(0, -1).join('');
      }
    } else if (ch === '\x03') {
      line = '';
      term.write('^C');
      prompt();
    } else if (ch >= ' ') {
      line += ch;
      term.write(ch);
    }
  }
});

function renderCard() {
  const scenario = machine.state.scenario;
  const index = SCENARIOS.indexOf(scenario);
  const card = index === -1 ? t.install : t.scenarios[index];
  const scenes = $('scenarios');
  scenes.replaceChildren(
    scenes.firstElementChild as HTMLElement,
    ...SCENARIOS.map((id, i) => {
      const [number, ...rest] = (t.scenarios[i]?.title ?? '').split(' ');
      const button = el('button', 'btn');
      button.append(el('b', '', number), rest.join(' '));
      button.setAttribute('type', 'button');
      button.setAttribute('aria-pressed', String(id === scenario));
      button.addEventListener('click', () => void loadScenario(id));
      return button;
    }),
  );
  $('card-title').textContent = card?.title ?? '';
  $('card-body').textContent = card?.body ?? '';
  const step = guess === undefined ? 0 : firstVerdict === undefined ? 1 : 2;
  $('steps').replaceChildren(
    ...t.steps.map((label, i) => {
      const li = el('li', '', label);
      li.dataset.n = String(i + 1);
      if (i === step) li.setAttribute('aria-current', 'step');
      return li;
    }),
  );
  $('predict-label').textContent = t.predict;
  for (const [id, verdict] of [['guess-allow', 'allow'], ['guess-deny', 'deny']] as const) {
    const button = $(id) as HTMLButtonElement;
    button.textContent = verdict === 'allow' ? t.allow : t.deny;
    button.disabled = guess !== undefined;
    button.setAttribute('aria-pressed', String(guess === verdict));
  }
  const reveal = $('reveal');
  reveal.hidden = guess === undefined || firstVerdict === undefined;
  if (guess !== undefined && firstVerdict !== undefined) {
    reveal.textContent = t.youGuessed(guess === 'allow' ? t.allow : t.deny, firstVerdict === 'allow' ? t.allow : t.deny, guess === firstVerdict);
    reveal.dataset.result = guess === firstVerdict ? 'right' : 'wrong';
  }
  $('chips-label').textContent = t.tryChips;
  $('chips').replaceChildren(
    ...CHIPS[scenario].map((command) => {
      const chip = el('button', 'btn chip', command);
      chip.setAttribute('type', 'button');
      chip.addEventListener('click', () => {
        if (guess === undefined || busy) return;
        if (narrow()) selectTab('term');
        setLine(command);
        term.focus();
      });
      return chip;
    }),
  );
  $('lock').textContent = t.locked;
  lab.dataset.locked = String(guess === undefined);
}

function selectTab(name: string) {
  lab.dataset.tab = name;
  for (const tab of document.querySelectorAll<HTMLElement>('.tab')) tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
}

async function renderPanel() {
  const snap = await machine.snapshot();
  $('install-state').textContent = snap.installed ? t.installed : t.notInstalled;
  const item = (text: string, has: boolean) => {
    const li = el('li', has ? '' : 'no');
    li.append(el('span', '', has ? t.has : t.hasNot), el('span', '', text));
    return li;
  };
  $('panel-accounts').replaceChildren(
    ...snap.accounts.map((account) => {
      const box = el('div', 'who');
      const list = el('ul', '');
      list.append(...account.can.map((text) => item(text, true)), ...account.cannot.map((text) => item(text, false)));
      box.append(el('h4', '', account.name), list);
      return box;
    }),
  );
  const column = (title: string, repos: { name: string; commits: { oid: string; message: string }[] }[]) => {
    const box = el('div', '');
    box.append(el('h4', '', title));
    for (const repo of repos) {
      const card = el('div', 'repo');
      const commits = el('ol', '');
      if (repo.commits.length === 0) commits.append(el('li', '', t.noCommits));
      for (const c of repo.commits) commits.append(el('li', '', `${c.oid} ${c.message}`));
      card.append(el('h5', '', repo.name), commits);
      box.append(card);
    }
    return box;
  };
  const gate = el('div', 'repos__gate', t.gate(firstVerdict));
  if (firstVerdict !== undefined) gate.dataset.verdict = firstVerdict;
  const repos = el('div', 'repos');
  repos.append(
    column(t.localRepos, snap.local.map((r) => ({ name: `${r.path} · ${r.branch}`, commits: r.commits }))),
    gate,
    column(t.githubRepos, snap.github.map((r) => ({ name: `${r.name} · ${r.visibility}`, commits: r.commits }))),
  );
  $('panel-repos').replaceChildren(repos);
  const log = el('div', 'log');
  log.append(el('h4', '', t.logTitle), el('pre', '', snap.log.length === 0 ? t.noLog : snap.log.join('\n')));
  $('panel-log').replaceChildren(log);
}

async function loadScenario(id: ScenarioId) {
  busy = true;
  guess = undefined;
  firstVerdict = undefined;
  await machine.load(id);
  term.reset();
  busy = false;
  if (needsKey(id)) write(`# ${t.pasteKey}\n`);
  term.write(shell.prompt());
  renderCard();
}

async function showVersion() {
  // vendor/VERSION 由 build.ts 写，内容是钉住的 gitGator tag
  const response = await fetch(new URL('./vendor/VERSION', import.meta.url));
  if (response.ok) $('version').textContent = `gitGator ${(await response.text()).trim()}`;
}

function setupStatic() {
  $('title').textContent = t.demo;
  $('back').textContent = t.back;
  if (lang === 'en') ($('back') as HTMLAnchorElement).href = '/en/projects/gitgator/';
  $('scene-label').textContent = t.scenes;
  $('reset').textContent = t.reset;
  $('from-install').textContent = t.fromInstall;
  $('machine-title').textContent = t.machine;
  $('term-title').textContent = 'you@mac';
  $('foot').textContent = t.foot;
  const fullscreen = $('fullscreen') as HTMLAnchorElement;
  fullscreen.textContent = t.fullscreen;
  fullscreen.hidden = window.parent === window;
  fullscreen.search = lang === 'en' ? '?lang=en' : '';
  for (const tab of document.querySelectorAll<HTMLElement>('.tab')) {
    tab.textContent = t.tabs[tab.dataset.tab as keyof typeof t.tabs];
    tab.addEventListener('click', () => selectTab(tab.dataset.tab as string));
  }
  selectTab(narrow() ? 'term' : 'accounts');
  $('reset').addEventListener('click', () => void loadScenario('clean'));
  $('from-install').addEventListener('click', () => void loadScenario('install'));
  for (const [id, verdict] of [['guess-allow', 'allow'], ['guess-deny', 'deny']] as const) {
    $(id).addEventListener('click', () => {
      guess = verdict;
      renderCard();
      term.focus();
    });
  }
}

machine.subscribe(() => void renderPanel());
machine.onPush((event) => {
  if (firstVerdict === undefined) firstVerdict = event.verdict;
  $('timing').textContent = event.ms > 0 ? `${Math.round(event.ms)} ms` : '';
  renderCard();
  void renderPanel();
});

setupStatic();
void showVersion();
new ResizeObserver(() => fit.fit()).observe($('terminal'));
await machine.start();
fit.fit();
term.write(shell.prompt());
renderCard();
