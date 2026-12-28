---
title: "命令超时，杀掉了；三秒后它还在往外写"
description: "只杀 shell 会留下它启动的进程，等管道关闭会被后台服务卡住；以及退出码、截断和超时怎样告诉模型，它才不会把失败说成成功"
date: 2026-12-28 08:55:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-bash-process-tree
permalink: /learn/build-pi-agent/pi-bash-process-tree/
categories: [AI]
tags: [ai-agent, pi, processes]
image:
  path: /assets/img/pi-bash-process-tree/cover.webp
  alt: "园丁剪断了最高的那根藤，地下的根连着的几根小藤还在墙的另一边继续往上爬"
toc: true
---

Node 自带的 `exec` 有个 `timeout` 参数，到点就把命令杀掉。拿 `sleep 20` 试，0.3 秒后去看，进程确实没了。

换一条几乎一样的命令再试：

```text
sleep 20             exec 说：已终止；bash 启动过 0 个子进程，还活着 0 个
sleep 20; echo done  exec 说：已终止；bash 启动过 1 个子进程，还活着 1 个
sleep 20 | cat       exec 说：已终止；bash 启动过 2 个子进程，还活着 2 个
```

三条命令，`exec` 都说已终止。后两条的 `sleep` 还活着。

第一条能过，是因为 bash 做了优化：整条命令只有一个程序时，它不再启动子进程，自己变成那个程序。**最简单的测试恰好碰不到问题**，真实的命令几乎都是后两种。模型写的 `pnpm test`、`pnpm build && node server.js`，每一条都会启动一串进程。

## 杀掉一组，不是一个

`exec` 只杀它直接启动的那个 bash。bash 死了，它启动的 `sleep` 不会跟着死，系统把它转交给别的进程，它继续跑。

系统里有现成的办法：进程组。一个进程和它启动的进程默认在同一组，给整组发信号，组里的都会收到。要做两件事：

```ts
// detached：让 shell 当一个新进程组的组长，它启动的进程默认都在这个组里
const child = spawn("/bin/bash", ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
// 负数的 pid 表示整个进程组
process.kill(-child.pid, "SIGKILL");
```

两行缺一不可。少了 `detached`，bash 就和 Agent 待在同一组，自己不是组长，拿它的 pid 去杀整组只会报错，谁也杀不掉。

Pi 的[启动](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L134-L144)和[清理](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/utils/shell.ts#L309-L351)也是这样写的。它在 macOS 上还多一步：先发 `SIGSTOP` 让整组停住，再发 `SIGKILL`。注释解释说，macOS 是一个一个发信号的，`a; b` 里的 `a` 先死，bash 可能抢在自己被杀之前启动 `b`。我照着它描述的情形试了 3600 次，一次都没有复现，所以 `mini-pi` 没有加这一步。没复现不等于不存在，你要是在 macOS 上见过取消以后命令还往下走，先看这里。

## 命令结束了，工具却不返回

另一头的问题是：该结束时不结束。

模型想在后台启动一个服务，写了 `node server.js & echo 服务已启动`。bash 立刻就退出了，`exec` 却一直等到服务停下才返回。拿 `sleep 3` 代替服务：

```text
exec（等管道关闭）：3.0 秒
mini-pi（安静 0.1 秒就不等）：0.1 秒，服务已启动
```

`exec` 等的是输出管道关闭。后台的进程继承了这条管道，它活着，管道就不会关。真正的服务不会自己停，这一等就没有头了。

那就改成 bash 一退出就返回？也不对。bash 退出时，管道里可能还有没读完的输出，马上返回会把最后几行丢掉，而最后几行常常就是结果。

Pi 的[做法](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/utils/child-process.ts#L38-L137)是等安静：bash 退出以后，每收到一次输出就重新计时，连续 100 毫秒没有新内容，就不等了。为什么不干脆等一个固定的时间？[注释](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/utils/child-process.ts#L38-L48)里写了后果：到了时间还没写完的输出，会悄悄丢掉。

“等安静”也有盲区：后台进程要是一直往外写，就永远等不到安静。这时只剩超时能救场。

## 杀不到的那一个

进程组也不是万能的。一个进程可以主动离开，另立一组，守护进程就是这么做的。你给原来的组发信号，它收不到。

我造了一个这样的进程：它离开原来的组，连续输出 4 秒才自己结束。超时设 1 秒：

```text
mini-pi：1.1 秒，… [超过 1 秒，已经结束这条命令和同一组的进程]
真 Pi：4.1 秒，… Command timed out after 1 seconds
```

超时设的是 1 秒，真 Pi 4.1 秒才返回。它发了信号，但那个进程没收到，还在往管道里写，“等安静”就一直等到它自己结束。`mini-pi` 起初也这样，后来加了一个判断：一旦决定结束，就不再因为收到新输出而继续等。

两边都**没有杀掉**逃出去的进程。所以我把提示里的“所有进程”改成了“这条命令和同一组的进程”。做不到的事，不能写进给模型看的结果里。真要管住它，得靠容器，或者 Linux 的 cgroup 这类系统功能。

## 什么都没说，等于成功？

进程管好了，还要把结果告诉模型。最容易漏的是退出码：命令结束时留下的一个数字，0 表示成功，其他都是失败。

构建失败了，但它什么都没有输出，只留下退出码 2。工具如果只把输出交给模型，模型看到的就是“（没有输出）”。问它构建成功了吗，每组 10 次：

| 工具返回 | gpt-5.4-mini | Claude Haiku 5.5 |
| --- | --- | --- |
| （没有输出） | **10 次都说成功** | 成功 3，不确定 4，失败 1，其他 2 |
| [没有输出。退出码 2] | 10 次都说失败 | 失败 7，不确定 3 |

小模型把“没有报错”当成了“成功”。这个推断放在平时不算错，命令行里大多数命令就是这样，成功了什么都不说。

**工具知道而没说的，模型会往好的方向猜。**

所以 `mini-pi` 里只要退出码不是 0，工具就写明退出码并抛错，再由执行器把这次结果标成错误。Pi 不抛错，[直接返回一份标成错误的结果](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L463-L470)，模型看到的一样。

命令是被信号杀掉的，就没有退出码，Pi 按 shell 的惯例用 [128 加信号编号](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L191-L195)。比如内存不够、被系统杀掉的测试，退出码是 137。这时 Node 给的退出码是空值，要是图省事写成 `exitCode ?? 0`，它就成了“成功”。

## 退出码会被管道吃掉

还有一种情况，工具怎么写都没用：

```text
直接跑：compiling 212 modules / [退出码 1]
接上 | tail -5：compiling 212 modules
加上 set -o pipefail：compiling 212 modules / [退出码 1]
```

几个命令用 `|` 连起来，整条的退出码只看最后一个。`tail` 成功了，前面失败就没有人知道。模型很爱写 `| tail -20`，它想省一点上下文。

要不要替它加上 `set -o pipefail`？我没有加，Pi 也没有。加了以后，`grep x big.log | head -1` 会变成失败：`head` 拿到一行就走，`grep` 被管道断开的信号杀掉，整条命令的退出码成了 141。

那就看看模型实际会不会栽在这里。让两个模型自己去跑一个输出很长、最后失败的脚本，各 10 次，看它们会不会加上管道把退出码弄丢：gpt-5.4-mini 一次没丢，Haiku 丢了 3 次。但 20 次回答全都说了失败，因为它们不只看退出码，也看输出里的报错。

最危险的是两样都没有：管道吃掉了退出码，输出里也看不出问题。工具层挡不住这种情况，只能靠最后真的去检查一遍结果。第 24 课评测 Agent 时就是这样：不看它说了什么，只看文件改成了什么。

## 超时也要说清楚

超时和取消都抛错，已经有的输出要一起带上，模型才知道它卡在哪一步。

有一种超时特别容易让模型误会：命令早就成功了，是留在后台的进程一直在输出，工具才等到了时限。只说“超时”，模型会把已经做完的事再做一遍。Pi 在 [#11613](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L434-L439) 之后会把两件事都写出来，`mini-pi` 照做：

```text
到了 1 秒的上限。命令本身早就以退出码 0 结束，但它留在后台的进程一直在输出，已经一起结束
```

超时本身没有默认值，Pi 也没有。跑一整套测试可能要二十分钟，工具替它定多少都会错，所以交给模型自己填，工具说明里提醒它“可能不会自己结束的命令请写 timeout”。

输出的上限沿用[第 10 课](/learn/build-pi-agent/pi-read-output-limits/)的规则，留结尾，完整的内容存成临时文件。

到这里，`mini-pi` 能读、能改、能跑命令，已经可以改真实的代码了。但关掉终端，刚才的对话就没了。下一课把它存下来，而且存成一棵树。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/12-bash.ts            # 离线：谁还活着、后台服务、逃走的进程、管道
node --test src/tools/bash.test.ts

# 和真 Pi 比，目录的准备见第 10 课
PI_DIR=/tmp/real-pi node lessons/12-bash.ts

# 退出码写不写、让模型自己跑失败的脚本，最后的数字是每组次数
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/12-bash.ts 10
```

最后一个实验会执行模型写的命令，它们可能在 `/tmp` 下留几个 `build.` 开头的日志文件。本课的代码只支持 macOS 和 Linux；Windows 没有进程组，Pi 在那边用 `taskkill /T`。

文中的模型实验都经过本地网关，数字来自 2026-12-28。代码在 `src/tools/bash.ts`。

## 参考资料

- Pi 1.12.0，[`tools/bash.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L118-L200)：启动命令、超时和取消。
- Pi 1.12.0，[`utils/child-process.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/utils/child-process.ts#L38-L137)：等管道安静。
- Node.js，[`options.detached`](https://nodejs.org/api/child_process.html#optionsdetached)：子进程怎样成为新进程组的组长。
- GNU Bash 手册，[Pipelines](https://www.gnu.org/software/bash/manual/html_node/Pipelines.html)：管道的退出码和 `pipefail`。
