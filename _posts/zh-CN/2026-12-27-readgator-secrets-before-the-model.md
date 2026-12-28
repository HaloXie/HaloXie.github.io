---
title: "让 AI 读 .env，但只让它看到名字"
description: "AI 排查配置问题时需要知道有哪些变量，不需要知道密码是什么。readGator 在工具结果交给模型之前把值换成占位符，这篇讲它怎么做、误遮过什么、挡不住什么。"
date: 2026-12-27 11:35:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
image:
  path: /assets/img/readgator-secrets-before-the-model/cover.webp
  alt: 一张纸穿过鳄鱼造型的扫描器，纸上的钥匙被橙色贴片盖住，其余内容仍可阅读
translation_status: pending
page_id: readgator-secrets-before-the-model
permalink: /posts/general/readgator-secrets-before-the-model/
categories: [Tools]
tags: [readgator, security, agent, claude-code, codex, secrets]
toc: true
---

服务起不来，报错说连不上数据库。你让 AI 编程工具查一下，它很自然地跑了一句 `cat .env`。

问题找到了：变量名少写了一个下划线。可数据库密码也进了对话。它被发给了模型服务商，写进了本机的会话记录，后面每一轮请求还会再带上一次。

AI 没做错什么，不看配置就查不出配置的问题。但它需要的只是**有哪些变量、名字对不对**，从头到尾用不上密码本身。

[readGator](https://github.com/cognirail/readgator) 就做这一件事：在工具的结果交给模型之前，把密钥的值换掉，名字留下。

```text
DB_HOST=mock_value_masked
DB_PASSWORD=mock_value_masked
```

磁盘上的文件没有变，程序运行时读到的仍是真实的值。现在支持 Claude Code、Codex、Antigravity CLI 和 Pi。

## 直接禁止读取，为什么不够

Claude Code 本来就能写一条规则，禁止读 `.env`。两个地方不合用。

**一是挡不全。**[官方文档](https://code.claude.com/docs/en/permissions)写得很清楚：这类规则管内置的读文件工具，也管它认得出的 `cat`、`head` 等命令；AI 写一段 Python 或 Node 脚本，由脚本自己打开文件，就不在范围内（2026 年 12 月 27 日查证）。

**二是挡得太多。**整个文件都读不到，AI 只能反过来问你“`.env` 里有没有 `DB_HOST`”。你为了省事，多半会自己贴给它，密码又进去了。

所以 readGator 不管“能不能读”，只管“读到的结果里有什么”。命令照常执行，输出在交给模型前被改写。

## 按来源分两种遮法

有些密钥一眼能认出来，比如 GitHub 的令牌有固定开头。有些完全没有特征，`password=hunter2` 里的 `hunter2` 和普通单词没有区别。

所以要看内容从哪里来：

| 内容来自 | 怎么遮 | 结果 |
| --- | --- | --- |
| 普通文件、命令输出、MCP 结果 | 只换认得出格式的密钥 | 其他内容一字不动 |
| `.env`、`~/.aws/credentials` 这类文件 | 每个值都换 | 只剩名字 |
| Kubernetes Secret | 每个值都换；写明要打印它的命令直接拒绝 | 只剩名字，或者一句说明 |
| 太大，没查完 | 整段换掉 | 一个占位符 |

认格式的规则和 [gitGator](/posts/general/gitgator-unbypassable-push-gateway/) 共用一份，为什么单独拆仓，我写在[另一篇](/posts/general/secret-rules-own-repo/)里。

`source .env`、`cp .env .env.bak` 这类不打印内容的命令不受影响。

## 遮完还有一个坑：占位符会被写回去

这是我做之前没想到的。

AI 读到的是 `DB_PASSWORD=mock_value_masked`。接着你让它给文件加一个变量，它可能把整份内容重写一遍，**占位符就盖掉了真正的密码**。本来是防泄漏，结果弄丢了数据。

所以写文件时还要加一道检查：往 `.env` 这类文件，或者现在就含有密钥的文件里写占位符，直接拒绝，并告诉模型原因。

还有一种情况也要想到：遮盖程序自己坏了怎么办？比如 Node 升级后起不来。如果照常放行，你会以为有保护，其实没有。readGator 的选择是**这时工具和命令都不执行**，并说明原因。不方便，但你会立刻知道。

## 误遮真的会耽误事

写这几篇文章时，我让 agent 从几个仓里收集材料，其中包括一份更新日志。回来的结果几乎每一行都是 `mock_value_masked`。

原因是它在同一条命令里顺手写了一小段演示代码，里面出现了 `.env` 这个文件名。readGator 从命令里看到了 `.env`，判断不出哪几行输出来自它，就把整条命令的输出都遮了。去掉那个文件名再跑一次，一切正常。

这是有意选的方向：分不清时宁可多遮。多遮了，重跑一次就好；少遮了，密钥已经发出去，收不回来。但误遮太多，人会烦到把它关掉，那就一点保护都没有了。

所以要知道它遮得准不准。readGator 有一份读取日志，默认关闭。打开用一段时间后，从里面抽几十条，由你逐条判断对错，就能算出误遮和漏遮的比例。

可记录“哪里可能漏了密钥”的日志，本身就很危险。它的做法是：

- 日志里不写完整的值，只写“16 位：小写+数字”这样的描述，有时加头尾几个字符。
- 每条单独加密。磁盘上只有公钥，所以 agent 能往里写，读不出来。
- 解开要用 Mac 的安全芯片，并由你按指纹或输密码确认。

## 它挡不住什么

**readGator 防的是 AI 无意中读到密钥，不防有意绕过。**下面几种情况，模型仍会看到原文：

- **没有格式，又看不出来自哪个文件。**比如先 `source .env`，再 `echo $DB_PASSWORD`。
- **编码过的密钥。**转成 base64，或者逐个字符拆开。
- **不经过工具的内容。**你用 `@` 引用的文件，或者自己粘贴的文字。
- **工具失败时的错误信息。**

完整清单在 [README](https://github.com/cognirail/readgator#readme)，比这里长得多。如果你担心的是 AI 被恶意内容操纵、主动往外送数据，靠遮盖解决不了，得用沙箱和网络限制，可以看[权限与沙箱](/learn/agent-zero-to-one/sandbox-permissions-hitl/)那一课。

速度上，它会让 Claude Code 的每条 Bash 命令多花大约 75 毫秒。

## 想试一下

需要 Node.js 24.22.2 以上，克隆仓库即可，不用装依赖：

```sh
git clone https://github.com/cognirail/readgator
```

然后照 README 把几段配置合并进你所用工具的配置文件，重开会话。

装完一定要验证。让 AI 执行下面这条命令，它会打印一个假的 GitHub 令牌：

```sh
printf 'ghp''_%036d\n' 0
```

AI 说它看到的是 `mock_github_masked`，就是生效了。看到一长串 0，说明 hook 没有运行：Codex 要先在 `/hooks` 里信任新的 hook，其他工具先检查路径。

最后一件事和工具无关：如果某个密钥以前已经进过对话，装上 readGator 也收不回来。**去服务商那里吊销它，换一个新的。**
