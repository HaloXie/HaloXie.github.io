---
title: "GitHub 拦自定义关键字要每人每月 19 美元，我在本机造了一道门"
description: "个人账号买不到 GitHub 的自定义关键字拦截，本地 hook 又能被跳过。gitGator 用独立的 macOS 系统用户保管 GitHub 写令牌，在转推前检查密钥格式和自定义关键字。"
date: 2026-12-16 12:00:00 +0800
pin: true
lang: zh-CN
page_id: gitgator-unbypassable-push-gateway
permalink: /posts/general/gitgator-unbypassable-push-gateway/
categories: [Tools]
tags: [gitgator, git, github, security, agent, macos, push-protection]
image:
  path: /assets/img/gitgator-unbypassable-push-gateway/cover.webp
  alt: 一只鳄鱼守着本机与 GitHub 之间唯一的门，手里拿着唯一的钥匙，带问题的文件被留在门口
toc: true
---

我想拦的只是几个词，比如 `intranet.example.com` 这样的内网域名。GitHub 的自定义拦截规则属于 Secret Protection，[官方定价](https://github.com/security/plans)是**每个活跃提交者每月 19 美元**。还得是 Team 或 Enterprise 的组织仓库。个人账号？拿着钱也买不到。

GitHub 的免费[推送保护](https://docs.github.com/en/code-security/concepts/secret-security/push-protection)（push protection）能在公开仓推送时拦住它认识的密钥，比如受支持的 AWS 凭据。这项检查在 GitHub 服务器上跑，本地跳过 hook 也躲不开；误报要走 GitHub 自己的放行流程。要让它检查你自己定义的模式，才需要买 [GitHub Secret Protection](https://docs.github.com/en/code-security/how-tos/secure-your-secrets/customize-leak-detection/defining-custom-patterns-for-secret-scanning)。

白天我写公司代码，晚上维护自己的博客和开源工具。两边用的是同一台电脑、同一个编辑器，还有同一个替我干活的 AI agent。它要是不小心把含内网域名的配置送进博客仓库，GitHub 不会把这个域名当成密钥拦下来。

于是我做了 [gitGator](https://github.com/cognirail/gitgator)：一道装在本机的推送网关。它在 Mac 上另建一个系统账号，由这个账号保管能写 GitHub 的令牌（下文叫写凭据）；每次推送先检查内容，检查通过后再由网关转推到 GitHub。

**撤掉日常账号能用的 GitHub 写凭据后，我和运行在同一账号下的 agent 都得经网关才能推送。** 这道门只管这台 Mac 上的 GitHub 推送，不管网页登录、其他设备或 CI。

gitGator 已发布到 [npm：`gitgator`](https://www.npmjs.com/package/gitgator)。想试用，可以先看[安装前需要确认什么](#安装前需要确认什么)。

## 一、本地 hook 为什么不够

拦关键字，第一反应是本地工具：gitleaks、pre-commit、自己写个 pre-push hook。我在[用 chezmoi 同步 dotfiles](/posts/general/chezmoi-secure-dotfiles-guide/) 那篇里也用了 Gitleaks。它们都能配自定义规则，也都免费。

问题在于检查和 GitHub 写凭据都在同一个账号里。Agent 不需要存心绕过检查：一次推送报错，它可能顺手加个 `--no-verify` 重试。哪怕客户端每次都跑 hook，只要 GitHub CLI（`gh`）还保留写权限，也可以不经过 Git，直接调 API 写入。

**只要写凭据还在你的账号里，任何在你账号里跑的检查都只是建议。**

## 二、换个位置做检查：凭据不在你手里

GitHub 把检查放在服务器上；gitGator 把检查放在另一个本机账号里。拉取和推送走不同的路：**拉取直连 GitHub；推送到允许的 GitHub 仓时，网关先检查，再用自己的写令牌转推。**

![拉取用 Keychain 里的只读令牌直连 GitHub。推送经全局改写后按主机分流：GitHub 仓经网关检查，通过才转推；放行主机原样推送，其余拒绝。本地路径不改写。](/assets/img/gitgator-unbypassable-push-gateway/push-gateway-flow.webp)
_流程图：用 SVG 代码绘制。_

1. **日常账号交出写凭据。** 安装脚本会创建隐藏的 `gitgator` 系统用户，登录 shell 设为 `/usr/bin/false`。GitHub 个人访问令牌（PAT）存在它的家目录，目录权限是 `700`，日常账号读不到。你按提示在网页撤掉本机 SSH 公钥对应的 GitHub 授权和其他写令牌，安装脚本退出本机 GitHub CLI 的登录，再确认 SSH、HTTPS、API 三条直写路径都被拒。
2. **全局配置只改推送地址，不改 `origin`。** Git 用 `pushInsteadOf` 把推送地址改写成 `gitgator::<原地址>`，交给 `git-remote-gitgator` 按主机分流。不用逐仓接入，新 clone 的仓也走同一套规则。推 GitHub 才进入网关（GitLab 主机写进 `gitlab_hosts` 后也走同一个网关，本文只讲 GitHub）；其他主机只有在 `pass_hosts` 里才原样放行、不扫描，否则拒绝。本地路径不改写。
3. **免密的是网关入口，不是整个账号。** sudoers（sudo 授权表）只对 `receive`（推送）、`check`（自检）和 `visibility`（查可见性）免密，没有拉取入口。网关启动时清空调用者带来的环境变量，检查目标是否符合 `github.com/<owner>/<repo>`，以及 `<owner>` 是否在 `owners`（允许经网关写入的账号或组织）里。检查不通过就拒绝。
4. **日常账号不能直接改动生效的代码和规则。** 两者由 root 管理。更新时你先确认要装的版本和提交，再由 CLI 调用 `sudo -k` 激活，不沿用缓存的 sudo 授权。root 会重算文件清单的哈希，确认待激活的文件就是刚才准备好的那个版本；这一步只核对文件没被换掉，不判断这个版本的代码是否可信。

把检查移到网关后，日常账号还能做什么？

| 绕过方式 | 结果 |
| --- | --- |
| 跳过或更换客户端 hook | 检查不在客户端，网关仍会检查 |
| 本地配置不再把推送交给网关 | 安装验收通过且没有重新引入写凭据时，直推仍会失败；`gitgator doctor` 可检查这类配置是否被改过 |
| 绕过网关，直接用本机 SSH 凭据推 GitHub | 被拒：已从 GitHub 撤掉本机公钥对应的授权 |
| 用本机凭据直接调用写入 API | 安装会退出本机 `gh` 并验证直写被拒；以后也不要把写令牌留在这台机器上 |
| 读 gitgator 的 PAT | 读不到：普通账号进不了它的家目录 |
| 改网关代码或关键字表 | 改不了：归 root 所有 |
| 改网关运行或读取的依赖文件 | 推送和查可见性前，网关先校验这些文件及其上级目录；校验失败就拒绝推送，不会带着写凭据继续运行 |

## 三、拦什么

| 规则 | 公开仓 | 私有仓 |
| --- | --- | --- |
| 密钥格式：私钥，以及 AWS、Google、Azure、GitHub、GitLab、OpenAI、Anthropic、Slack、Stripe、npm 等几百种 | 拦 | 拦 |
| 你的关键字表 | 拦 | 不检查这张表 |
| 新提交的身份（author 与 committer） | 校验 | 校验 |

身份校验能拦住新提交误用的姓名或邮箱。在 fork 仓中，网关识别出来自上游的提交，就跳过这一步。

扫描只能识别工具支持的密钥格式和你填进表里的关键字，不保证找出所有敏感内容。**把私有仓改成公开时，gitGator 不会补查历史。** 公开前仍要单独审查；如果真实密钥已经泄漏，先吊销并换新，不能只删那次提交。

几个细节决定了它用起来烦不烦：

- **重点扫这次新送到 GitHub 的内容。** 提交说明、提交身份、文件名、文件内容、附注 tag 和 ref（分支或标签的引用）名都在检查范围内。扫描文件内容和文件名时，网关会跳过目的地同路径旧版本里已有的行；换了路径或找不到旧版本，就按新内容检查。网关会读取二进制文件的原始内容，也会检查 Git LFS 指针对应的文件。读不到 LFS 文件就拒收。
- **每次推送都向 GitHub 查询可见性，不沿用本地清单。** 网关用自己的令牌调用 `GET /repos/<owner>/<repo>`，读取 `private` 字段。查询失败就分别等 1、2、4 秒再试，连首次查询共 4 次。仍无法确认时按公开仓扫描，不跳过关键字检查。
- **网关不认文件里的放行标记。** 行内放行标记网关一概不认，调用者传来的环境变量也不认。文件内容误报可以按仓、路径和规则登记例外，激活这项例外时仍需通过 `sudo -k` 认证。

下面是用占位域名写的拦截示例：

```text
[gitgator] 拒绝：拦截：推往 github.com/me/blog 的内容命中 1 处敏感规则
  仓可见性：公开
  _config.yml (3f2a91c0):12  kw:intranet.example.com  intranet.example.com

  确认是误报：在你的仓里跑下面的命令登记（会显示差异并给出 activate 命令），或改内容后重推
    gitgator allow add github.com/me/blog _config.yml kw:intranet.example.com
```

排查时先看命中位置，不要把含真实内部词的完整输出贴到公开 issue。输出里附带的登记命令只是线索，不要没核对就复制执行。确认为误报后，先核对仓、文件路径和规则，再用 `gitgator allow add` 登记并按提示激活。每个命中的文件和规则组合给一条登记命令，一次最多列 5 条（示例只命中 1 处，所以只有一条）；提交说明、文件名或 ref 名命中时不能这样放行。

想先看看自己的推送会被怎样处理，可以打开 [gitGator 在线实验台](/labs/gitgator/)：先猜结果，再在网页终端里推送，看网关是放行还是拦下。实验台的判定逻辑、规则和拒绝文案取自 gitGator 源码。

## 四、不确定就不放行

网关夹在你和 GitHub 中间，最怕的不是拦错，而是「两边对不上」：本地显示成功，GitHub 上没有；或者反过来。

所以转推放在 pre-receive 里做，并且以 GitHub 为唯一事实源：

1. 推送进入网关后，它先从 GitHub 刷新缓存。随后 `pre-receive`（Git 更新引用前运行的 hook）读取 GitHub 的 refs 快照，把本次要更新的引用旧值与 GitHub 的当前值比较。如果刷新缓存之后又有人更新了这个分支，快照和旧值对不上，网关就拒收；读不到快照也不转推。遇到分支落后，先在工作仓 `git pull --rebase`，解决冲突再推；这次拉取直连 GitHub，不经过网关。
2. 用 `git push --atomic --force-with-lease` 转推，租约值就是刚才的快照。多个分支一起推时，GitHub 拒其中一个，就全部不更新。
3. GitHub 明确拒收，整次推送失败；这批待推引用不会写入网关缓存。第 1 步刷新进缓存的 GitHub 内容照常保留。
4. 网络超时、拿不到明确结果，就再读一次 GitHub 核对：这次要更新或删除的每个 ref 都达到预期，才算成功。否则报「结果未知」：先 fetch 核对这些分支或标签，**不要直接重推**。如果推的是删除，要确认 GitHub 上的引用是否还在，不能拿本地留着的引用当证据。

不能等网关更新完分支再转推。[Git 不会用 `post-receive` 的退出码改变推送结果](https://git-scm.com/docs/githooks#post-receive)：它能把消息传给客户端，但转推失败时，本地仍可能报成功。

## 五、装上它要付出什么

- **慢。** 网关每次推送前都要从 GitHub 刷新缓存，再检查并转推。12 月 16 日我用 0.2.1 推了 4 次（之后的版本加了几百条密钥规则，没有重测），每次 1 到 2 个提交，网关日志记下的检查与转推耗时是 6 到 10 秒；这不含推送前的缓存刷新，也不是整条 `git push` 的耗时。
- **网关坏了，`owners` 里的 GitHub 仓就推不出去。** 用 `gitgator doctor` 自检，`--fix` 会逐项问过再修；排查某次推送时用 `gitgator log` 看分流和网关记录。卸载前先用 `gitgator uninstall --dry-run` 看会动哪些配置。正式卸载时，它会提示你到网页删掉网关写令牌，确认令牌失效后才继续；卸载不会恢复你原来撤掉的写授权。
- **你的账号不再保留带写权限的 `gh` 登录。** 建仓、改设置、合并 PR 要改走网页。`fetch`、`pull`、`clone` 仍直连 GitHub：凭据助手按 owner 从 Keychain 取 Contents 只读令牌；`gh-read` 读 GitHub API 也用这个令牌。只读令牌不能推代码，但能读授权给它的私有仓；这不是保护私有代码不被读取的沙箱。

浏览器不受这道门管：登录后，仍能直接在 GitHub 网页上改文件。新增 SSH 公钥或签发令牌通常要进入 [GitHub sudo mode](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/sudo-mode) 重新认证；进入后，2 小时内不用再次认证。我的做法是让 agent 用一个独立、没登录 GitHub 的浏览器配置文件（profile）。这只是使用约定，不是 gitGator 强制的隔离。

还有两条边界 gitGator 管不到：**本机管理员能改网关，GitHub 账号所有者也能重新签发写凭据。**

## 六、从 npm 安装

### 安装前需要确认什么

需要 macOS（Apple 芯片或 Intel 均可）、Command Line Tools、Node.js 24.22.2 或更新版本，以及 GitHub 账号。用下面的安装命令前，先配好 pnpm 的全局命令目录。安装会在 `owners` 里每个账号或组织下新建一个私有仓 `gitgator-canary`（重名就依次用 `-2`、`-3`），用来验证网关；卸载时不会删除它，需要的话到 GitHub 网页上手动删。

首次激活会以管理员权限运行安装代码，因此你得信任下载的包和本机 Node.js。指定版本和校验哈希可以确认装的是哪份文件，不能证明代码安全。如果这台 Mac 上还有必须直推 GitHub 的脚本，先安排好迁移再装。

网关写令牌是 [classic PAT](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-personal-access-token-classic)，需要 `repo` 和 `workflow` 两项权限。**`owners` 限制网关接受哪些推送。令牌能访问哪些仓库，仍由 GitHub 和组织的权限设置决定。** 如果组织不允许 classic PAT，或账号能访问你不愿让这枚令牌访问的仓，不要装。令牌只在你自己的终端按安装提示输入，不粘贴进聊天、脚本或公开 issue。

### 安装与验收

下面以安装 npm 上的 `0.4.1` 为例，安装前可先看[同版本的 GitHub 发布页](https://github.com/cognirail/gitgator/releases/tag/v0.4.1)。最新版本、手册和更新记录集中在 [gitGator 产品页](/projects/gitgator/)。在自己的终端、用日常账号运行，不要在命令前加 `sudo`；需要管理员确认时，CLI 会提示。

```sh
pnpm add -g gitgator@0.4.1
gitgator install
```

安装会新建私有测试仓（canary），验证网关能写，也能拦下测试用的密钥样例。接着签发各 owner 的只读令牌，按提示在网页撤掉**本机**的写授权，保留其他设备或 CI 在用的凭据。确认 SSH、HTTPS、API 直写被拒，且网关仍能写，才开启全局推送改写，再用新克隆的测试仓实推验收。

中断后重跑 `gitgator install` 即可续上。分步安装、撤权和卸载见[对应版本的操作手册](https://github.com/cognirail/gitgator/blob/v0.4.1/docs/manual.md)。

安装过程会逐步打印「第 N 步」，等它报出「第 7 步完成：全局推送改写已开」，再把仓交给 agent。光有全局改写还不够：旧写凭据如果没撤，网关就不是必经之路。

关键字表保存在 `~/.config/gitgator/keywords`，不要提交到仓库。日常加词可用 `gitgator keywords add` 并按提示激活；只保存本地文件不会改变网关的生效规则。

装好之后，日常还是普通的 `git push`。我不用给 agent 多加一条「记得先检查」的指令：它和我都用同一个普通账号，写凭据不在这个账号里。
