// 界面文字与模拟输出（install / allow 激活 / doctor 的简化文字）。网关与 helper 的拒绝文案不在这里：它们来自 vendor/ 的真实 i18n。
export type Lang = 'zh' | 'en';

/** ?lang= 优先；否则看路径：站点本地化把同一份 index.html 原样复制到 /en/labs/gitgator/，html lang 两处都是 zh-CN，不能拿来判断 */
export function pickLang(search: string, pathname: string): Lang {
  const query = new URLSearchParams(search).get('lang');
  if (query === 'en' || query === 'zh') return query;
  return pathname.startsWith('/en/') ? 'en' : 'zh';
}

const ZH = {
  title: 'gitGator 实验台：这次推送会被放行吗？',
  reset: '重置',
  fromInstall: '从安装开始',
  predict: '先猜：这次 git push 会怎样？',
  allow: '放行',
  deny: '拒绝',
  locked: '先在上面选一个答案，终端才会解锁。',
  youGuessed: (guess: string, actual: string, ok: boolean) => `你猜「${guess}」，实际「${actual}」。${ok ? '猜对了。' : '和你想的不一样，看看终端里的原因。'}`,
  tryChips: '点一下命令填进终端，再按回车：',
  pasteKey: '这一关的密钥由你来放：点第一条命令，把一个 AWS 示例 access key（AWS 文档里那种 AKIA 开头、20 位的）粘在末尾，再按回车。它只写进你浏览器里的虚拟仓。',
  tabs: { term: '终端', accounts: '账号', repos: '仓库', log: '网关日志' },
  machine: '这台机器',
  back: '← gitGator 产品中心',
  demo: '在线演示',
  scenes: '场景',
  steps: ['先猜', 'git push', '对照右侧「这台机器」'],
  has: '有',
  hasNot: '没有',
  gate: (verdict: 'allow' | 'deny' | undefined): string => (verdict === undefined ? '网关' : verdict === 'allow' ? '网关\n放行' : '网关\n拦下'),
  logTitle: 'gitgator log · 网关与 helper 的记录，你只能读',
  foot: '判定逻辑、规则与拒绝文案取自 gitGator 源码，字节转换（byte-text）为浏览器版；安装、sudo 与 GitHub 是模拟的',
  fullscreen: '全屏打开 ↗',
  localRepos: '本机仓',
  githubRepos: 'GitHub（虚拟）',
  noCommits: '（还没有提交）',
  noLog: '（还没有经网关的推送）',
  installed: '已安装 gitGator',
  notInstalled: '还没装 gitGator',
  accounts: (installed: boolean) =>
    installed
      ? [
          { name: 'you（你和你的 agent）', can: ['读写本机仓', 'GitHub：只有只读令牌（Keychain）', 'sudo：只能免密调网关推送入口'], cannot: ['拿不到 GitHub 写令牌'] },
          { name: 'gitgator（隐藏系统账号）', can: ['持有 GitHub 写令牌（repo, workflow）', '跑网关：身份校验、内容扫描、转推', '写 /var/log/gitgator/push.jsonl'], cannot: ['你的账号改不了它的文件'] },
        ]
      : [{ name: 'you（你和你的 agent）', can: ['读写本机仓', 'GitHub：写令牌在 osxkeychain，可直推任意仓'], cannot: [] }],
  scenarios: [
    { title: '1 干净提交', body: '在 demo 仓加一篇笔记，推到你自己的 GitHub 仓。' },
    { title: '2 带 AWS 密钥', body: '把一个 AWS 访问密钥写进配置文件，提交后推送。' },
    { title: '3 误报', body: 'NOTICE 里写了上游项目名 acme-corp，它恰好在你的私有关键字表里，而 demo 是公开仓。被拦后照抄拒绝输出里的 allow 命令，再推一次。' },
    { title: '4 提交身份不对', body: '这条提交是用工作邮箱签的。被拦后按拒绝输出给的命令改身份、重写提交，再推。' },
    { title: '5 推别人的仓', body: '在 fork 来的 sdk 仓里，origin 还指着上游 acme-corp/sdk，它不在你的 owners 里。' },
  ],
  install: { title: '从安装开始', body: '还没装 gitGator：先直接推一次带密钥的提交，看看会怎样；再跑 gitgator install，换个提交再推。' },
  help: [
    '可用命令（实验台里的子集）：',
    '  ls  cat  echo  cd  pwd  clear  help',
    '  git init|add|commit|status|log|remote|config|push|rebase',
    '  gitgator install|log|allow add|doctor',
    '  用 && 串几条命令；↑↓ 翻历史',
  ],
  simulated: '（模拟）',
  installSteps: [
    ['1 写配置', ['✓ 界面语言：中文', '✓ login = halo，owners = halo', '✓ identity = Halo <halo@users.noreply.github.com>', '✓ 写好 ~/.config/gitgator/config（600）']],
    ['2 关键字表', ['✓ ~/.config/gitgator/keywords：acme-corp']],
    ['3 放行 host', ['✓ pass_hosts =（不放行其他主机）']],
    ['4 建网关', ['Password:（模拟 sudo，已确认）', '✓ 建隐藏系统用户 gitgator 与家目录', '✓ 写 /etc/sudoers.d/gitgator（visudo -c 通过）', '✓ 建推送日志目录 /var/log/gitgator']],
    ['5 网关写令牌', ['✓ 写令牌属主 halo，scope repo, workflow，存进 gitgator 家目录', '✓ canary 闸门：形似 AWS 密钥的文件被拦，workflow 文件推得上']],
    ['6 撤写留读', ['✓ 只读令牌存进 Keychain（每个 owner 一枚）', '✓ 退出本机 gh 登录，撤掉本机写授权（模拟网页操作）']],
    ['7 开全局改写', ['✓ probe deny：本机直写 GitHub 的路全拒', '✓ 写四条 pushInsteadOf 并读回', '✓ 新 clone 实推：干净提交过、含密钥的被拦']],
  ] as [string, string[]][],
  installDone: '装好了。之后的 git push 都先经 helper 分流、再进网关。',
  alreadyInstalled: '已经装好了（gitgator status：第 4–7 步全部完成）。',
  allowActivate: ['展示已装提交，确认激活新规则？[y/N] y（模拟确认）', 'Touch ID ✓（模拟 sudo）', '✓ 规则已激活（--rules-only：只有 policy/ 变了）'],
  allowWritten: (line: string) => `✓ 写进 ~/.config/gitgator/allow：${line}`,
  allowUsage: '用法：gitgator allow add <github.com/owner/repo> <路径通配> <kw:词|secret:类型> [-m <说明>]',
  allowBad: '格式不对：一行三列 <仓> <路径通配> <规则通配>',
  needInstall: '还没装 gitGator：先跑 gitgator install',
  logFiles: '日志：/var/log/gitgator/push.jsonl  ~/.local/state/gitgator/route.jsonl',
  doctor: {
    insteadOf: '全局 pushInsteadOf 四条都在',
    links: '/usr/local/bin 下三个链接都指向固定入口',
    identity: (repo: string, ok: boolean, actual: string) => (ok ? `${repo}：提交身份等于网关身份` : `${repo}：提交身份是 ${actual}，网关要的不是它`),
    clean: '全部通过',
    failed: '有没过的项：按上面的提示处理',
  },
  unknownCommand: (name: string) => `zsh: command not found: ${name}（输入 help 看实验台支持的命令）`,
  notRepo: 'fatal: not a git repository (or any of the parent directories): .git',
  rebaseOnly: '实验台只支持拒绝输出里给的那一种 rebase：git rebase -r --exec "git commit --amend --no-edit --reset-author" <基点>',
  direct: '（没装 gitGator：直接用你的写令牌推到 GitHub，没有任何检查）',
};

type Words = typeof ZH;

const EN: Words = {
  title: 'gitGator lab: will this push get through?',
  reset: 'Reset',
  fromInstall: 'Start from install',
  predict: 'Guess first: what will this git push do?',
  allow: 'Allowed',
  deny: 'Refused',
  locked: 'Pick an answer above to unlock the terminal.',
  youGuessed: (guess, actual, ok) => `You guessed "${guess}"; it was "${actual}". ${ok ? 'Right.' : 'Not what you expected: read the reason in the terminal.'}`,
  tryChips: 'Click a command to type it into the terminal, then press Enter:',
  pasteKey: 'You supply the key here: click the first command, paste an AWS example access key at the end (the kind in the AWS docs, AKIA plus 16 characters), then press Enter. It only goes into the virtual repo in your browser.',
  tabs: { term: 'Terminal', accounts: 'Accounts', repos: 'Repos', log: 'Gateway log' },
  machine: 'This machine',
  back: '← gitGator product page',
  demo: 'Live demo',
  scenes: 'Scenes',
  steps: ['Guess', 'git push', 'Check "This machine"'],
  has: 'Has',
  hasNot: 'No',
  gate: (verdict) => (verdict === undefined ? 'gateway' : verdict === 'allow' ? 'gateway\nallowed' : 'gateway\nrefused'),
  logTitle: 'gitgator log · written by the gateway and helper, read-only for you',
  foot: 'Verdict logic, rules and refusal text come from the gitGator source; byte conversion (byte-text) is a browser build; install, sudo and GitHub are simulated',
  fullscreen: 'Open full screen ↗',
  localRepos: 'Local repos',
  githubRepos: 'GitHub (virtual)',
  noCommits: '(no commits yet)',
  noLog: '(no pushes through the gateway yet)',
  installed: 'gitGator installed',
  notInstalled: 'gitGator not installed',
  accounts: (installed) =>
    installed
      ? [
          { name: 'you (you and your agent)', can: ['read and write local repos', 'GitHub: read-only tokens only (Keychain)', 'sudo: may only call the gateway push entry, no password'], cannot: ['cannot reach a GitHub write token'] },
          { name: 'gitgator (hidden system account)', can: ['holds the GitHub write token (repo, workflow)', 'runs the gateway: identity check, content scan, forward', 'writes /var/log/gitgator/push.jsonl'], cannot: ['your account cannot change its files'] },
        ]
      : [{ name: 'you (you and your agent)', can: ['read and write local repos', 'GitHub: write token in osxkeychain, can push anywhere'], cannot: [] }],
  scenarios: [
    { title: '1 Clean commit', body: 'Add a note to the demo repo and push it to your own GitHub repo.' },
    { title: '2 AWS key', body: 'Write an AWS access key into a config file, commit it and push.' },
    { title: '3 False positive', body: 'NOTICE names the upstream project acme-corp, which is in your private keyword list, and demo is public. After the refusal, copy the allow command it prints and push again.' },
    { title: '4 Wrong identity', body: 'This commit was made with a work email. After the refusal, fix the identity with the command it prints, rewrite the commit, and push again.' },
    { title: '5 Someone else\'s repo', body: 'In the forked sdk repo, origin still points at upstream acme-corp/sdk, which is not in your owners.' },
  ],
  install: { title: 'Start from install', body: 'gitGator is not installed yet: push a commit with a key first and see what happens; then run gitgator install and push another one.' },
  help: [
    'Commands (the subset this lab supports):',
    '  ls  cat  echo  cd  pwd  clear  help',
    '  git init|add|commit|status|log|remote|config|push|rebase',
    '  gitgator install|log|allow add|doctor',
    '  chain with &&; arrow keys for history',
  ],
  simulated: '(simulated)',
  installSteps: [
    ['1 Config', ['✓ Language: English', '✓ login = halo, owners = halo', '✓ identity = Halo <halo@users.noreply.github.com>', '✓ wrote ~/.config/gitgator/config (600)']],
    ['2 Keywords', ['✓ ~/.config/gitgator/keywords: acme-corp']],
    ['3 Pass hosts', ['✓ pass_hosts = (no other host passes)']],
    ['4 Gateway', ['Password: (simulated sudo, accepted)', '✓ created hidden system user gitgator and its home', '✓ wrote /etc/sudoers.d/gitgator (visudo -c passed)', '✓ created push log directory /var/log/gitgator']],
    ['5 Write token', ['✓ write token owned by halo, scopes repo, workflow, stored in the gitgator home', '✓ canary gate: a file shaped like an AWS key is refused, a workflow file pushes']],
    ['6 Revoke write, keep read', ['✓ read-only tokens stored in Keychain (one per owner)', '✓ logged out of gh, revoked local write grants (simulated web steps)']],
    ['7 Global rewrite', ['✓ probe deny: every direct write path to GitHub is refused', '✓ wrote four pushInsteadOf entries and read them back', '✓ fresh clone push: clean commit passes, one with a key is refused']],
  ],
  installDone: 'Installed. Every git push now goes through the helper, then the gateway.',
  alreadyInstalled: 'Already installed (gitgator status: steps 4–7 done).',
  allowActivate: ['Showing the installed commit. Activate the new rules? [y/N] y (simulated)', 'Touch ID ✓ (simulated sudo)', '✓ Rules activated (--rules-only: only policy/ changed)'],
  allowWritten: (line) => `✓ Added to ~/.config/gitgator/allow: ${line}`,
  allowUsage: 'usage: gitgator allow add <github.com/owner/repo> <path-glob> <kw:word|secret:kind> [-m <note>]',
  allowBad: 'Bad format: one line, three columns <repo> <path-glob> <rule-glob>',
  needInstall: 'gitGator is not installed: run gitgator install first',
  logFiles: 'Logs: /var/log/gitgator/push.jsonl  ~/.local/state/gitgator/route.jsonl',
  doctor: {
    insteadOf: 'All four global pushInsteadOf entries present',
    links: 'The three links in /usr/local/bin point at the fixed entry',
    identity: (repo, ok, actual) => (ok ? `${repo}: commit identity equals the gateway identity` : `${repo}: commit identity is ${actual}, not the gateway identity`),
    clean: 'All checks passed',
    failed: 'Some checks failed: follow the hints above',
  },
  unknownCommand: (name) => `zsh: command not found: ${name} (type help for what this lab supports)`,
  notRepo: 'fatal: not a git repository (or any of the parent directories): .git',
  rebaseOnly: 'This lab only supports the rebase from the refusal: git rebase -r --exec "git commit --amend --no-edit --reset-author" <base>',
  direct: '(gitGator not installed: pushed straight to GitHub with your write token, nothing checked)',
};

export function words(lang: Lang): Words {
  return lang === 'en' ? EN : ZH;
}
