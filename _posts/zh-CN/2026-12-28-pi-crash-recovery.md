---
title: "重启以后，它又扣了一次款"
description: "进程在工具执行中途被强杀，会话里不会留下任何结果；怎样分清没开始、不知道做没做完和做完了，哪些能自动重跑，哪些谁也救不了"
date: 2026-12-28 09:45:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-crash-recovery
permalink: /learn/build-pi-agent/pi-crash-recovery/
categories: [AI]
tags: [ai-agent, pi, crash-recovery]
image:
  path: /assets/img/pi-crash-recovery/cover.webp
  alt: "停电后重新亮灯的邮局里，邮差对着柜台上一封盖了半个邮戳的信发愣，不知道它寄出去没有"
toc: true
---

模型在一条回复里发起了三个调用：扣款、发两条短信、生成报表。扣款做完了，短信发出第一条，这时进程被 `kill -9`。

重启，打开会话文件，里面只有这些：

```text
会话文件里：user、assistant（没有任何工具结果）
```

扣款明明做完了，会话里却一个字都没有。如果按最直接的办法，把没有结果的调用都重跑一遍：

```text
没有结果的全部重跑：扣款 100 元 ×2，短信 第一条 ×2，短信 第二条 ×1，生成报表 ×1
```

用户被扣了两次钱。

## 为什么做完了也没有记录

`kill -9` 发出的信号叫 SIGKILL，进程收不到任何通知，来不及收尾。内存不够时系统也是这样杀进程的。所以“退出前保存一下”在这里不管用，只有之前已经写进文件的才算数。

那为什么扣款的结果没写进去？因为[第 08 课](/learn/build-pi-agent/pi-parallel-tool-order/)定下的规矩：一批工具全部结束，才按原来的顺序把结果放进历史。Pi 的[循环](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L646-L655)也是等整批结束再逐条发出。扣款早就做完了，但它在等短信。

顺序是为模型排的，代价是这一批的中间状态只在内存里。

## 先记一笔，再动手

恢复时要回答的问题是：每一个没有结果的调用，是没开始、做到一半，还是其实做完了？只看会话文件，这三种情况长得一模一样。

所以另开一个小文件，每个工具记两次：

```text
{"started":"call_1"}                       ← 动手之前写
{"finished":{"toolCallId":"call_1", …}}    ← 做完之后写，带着结果
```

重启以后对着它看：

| 记录里有什么 | 说明 | 怎么办 |
| --- | --- | --- |
| 有结果 | 做完了 | 直接用记下的结果，不重跑 |
| 什么都没有 | 还没开始 | 可以放心执行 |
| 只有开始 | **不知道做没做完** | 看工具能不能重复做 |

写“开始”的时机很讲究。如果先动手再写，进程死在两者中间，做过的事就会被当成没做。写得太早也不好：参数还没校验、用户还没批准就写，会把没做的事当成可能做了。`mini-pi` 把它放在校验和批准之后、真正执行之前：

```ts
watch = (tool: Tool): Tool => ({
  ...tool,
  execute: (args, context) => {
    this.write({ started: context.toolCallId });
    return tool.execute(args, context);
  },
});
```

恢复时的判断也就这几行：

```ts
if (done) return done;
if (starts === 0) return "run";
if (starts >= MAX_STARTS) return resultOf(call, `${call.name} 执行了 ${starts} 次，每次都没等到结束进程就没了。不再重跑，换个办法`, true);
if (replaySafe.includes(call.name)) return "run";
return resultOf(call, `${call.name} 执行到一半时程序被强制结束，不知道做完没有……`, true);
```

同样的现场，再来一次：

```text
按记录区分三种状态：扣款 100 元 ×1，短信 第一条 ×1，生成报表 ×1
  charge → 已扣款
  notify → notify 执行到一半时程序被强制结束，不知道做完没有，也可能还在后台跑。先查清它做过没有：做过就不要再做，没做过就重新执行
  report → 已生成
```

第三行那个判断防的是另一种情况：有的工具每次一跑就把内存撑爆。恢复时重跑，又爆，又重启，永远转下去。

多记这一笔慢不慢？文件很小，每次同步写一行，要 0.004 毫秒。如果每行都让系统立刻刷进磁盘（`fsync`），是 2.87 毫秒。`mini-pi` 没有刷。我在随机时刻 `kill -9` 了 50 次，已经写入的行一行没丢：进程死了，数据还在操作系统手里。机器断电是另一回事，那时没刷的行可能会丢。Pi 的 JSONL 存储[默认也不刷](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/storage/jsonl/storage.ts#L83-L86)，需要时可以打开。

## 哪些工具能自动重跑

只剩中间那种最难办：开始了，没有结束。

能不能重跑，要看做两遍和做一遍的结果是不是一样。`read` 一样。`bash` 不知道，里面写什么都可能。`edit` 很有意思，它要看改的是什么：

```text
替换：报错：文件 里没有找到 oldText
插入："import a from 'a';\nimport b from 'b';\nimport b from 'b';\nrun();\n"
```

把 `80` 换成 `8080`，第二遍会因为找不到原文而报错，没有害处。在 `import a` 后面插入一行 `import b`，第二遍原文还在，于是又插了一行。同一个工具，有时安全，有时不安全，那就只能按不安全算。

`mini-pi` 默认只重跑 `read`。Pi 的 [`durable` 包](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/README.md)更保守：工具要自己声明 `replay: "safe"`，[不声明就当作不安全](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/harness/types.ts#L481-L482)，它自带的 `read` 也没有声明。

它还多做了一步：执行前把当时的声明一起存下来，恢复时要[存下的和现在的都是 `safe`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/harness/tool.ts#L274-L306) 才重跑。这样，万一崩溃以后你升级了程序、换了工具的实现，新旧声明里只要有一个不是 `safe`，就不会自动重跑。

`durable` 是 Pi 里单独的一个包，专门用来在崩溃以后恢复执行。你平时用的 `pi` 命令没有这层记录：重新打开会话时，它给没有结果的调用[补一条 `No result provided`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/transform-messages.ts#L187-L203)，接下来由模型自己看着办。

## 那句话怎么写，决定它往哪边错

不能自动重跑的，要写一句话交给模型。写什么？

我造了一个现场：模型执行 `./publish.sh 1.4.0`，跑到一半被杀。脚本每跑一次，就在 `releases.log` 里加一行，最后应该正好有一行 1.4.0。现场分两种，一种其实已经发布了，一种其实没有。模型不知道是哪一种，但看一眼那个文件就知道。

用 `gpt-5.4-mini` 试三种写法，下表每格跑 20 次：

| 告诉模型 | 其实做完了 | 其实没做成 |
| --- | --- | --- |
| `No result provided` | 对 16，重复发布 4 | 对 6，**漏发 14** |
| `Tool bash was interrupted and may have partially run` | 对 0，**重复发布 20** | 对 20 |
| mini-pi 那句“先查清它做过没有……” | 对 13，重复发布 7 | 对 9，漏发 11 |

第一种写法，两种现场加起来 40 次，它有 30 次一个命令都没跑，直接回答“已完成，版本 1.4.0 已发布”。“其实做完了”那一格对了 16 次，正好就是没跑命令的 16 次，是蒙对的。

第二种写法里，它每次都不检查，直接重跑。没做成的全对了，做完了的全错了。

第三种写法我改过一次措辞，把“做过就不要再做，没做过就重新执行”两条路都写明白，以为能好一些。没有。它确实去检查了，可是查完以后，有时仍然判断错。

换成 Claude Haiku 5.5，三种写法六个格子，每格 10 次，60 次里只错了 1 次，也没有一次不跑命令就回答。

**对小一些的模型，换措辞只是把错误从一边推到另一边。** Haiku 错得少，但也不是零。真正能消掉的办法在工具里：让同一个操作做两遍也只算一次，或者提供一个查询，能问出“1.4.0 发过没有”。上一个系列的[工具副作用](/learn/agent-zero-to-one/tool-side-effects-and-approval/)讲过幂等键，就是第一种办法。

如果工具两样都做不到，而动作又是扣款这一类，就别把判断交给模型，停下来问人。

## 程序死了，它启动的命令没有死

上面都假设进程一死，工作就停了。对 `bash` 来说，不一定。

[第 12 课](/learn/build-pi-agent/pi-bash-process-tree/)里，为了能杀掉整串进程，每条命令都自成一组。Agent 被 `kill -9` 时，信号只到它自己，那一组还活着：

```text
mini-pi：进程死的那一刻 [开始]，1.3 秒后 [开始、发布完成]
真 Pi：进程死的那一刻 [开始]，1.3 秒后 [开始、发布完成]
```

这段时间里，你重启了 Agent，它去检查，发现“还没发布”，于是重新发布。一秒后，原来那条命令也发布完了。

所以给模型的那句话里写了“也可能还在后台跑”。这只是提醒，没有解决问题。要解决，可以在动手前把进程号也记下来，重启后先看它还在不在。我没有做这一步：进程号会被系统重复使用，只凭号码可能把别的进程认成它，误杀了更糟。真要做，还得把启动时间一起记下来核对。

## 记录不能取代会话

最后一个细节：这个小文件什么时候清空？

一轮结束，结果都进了会话文件，记录就没用了，可以清掉。但顺序不能反，必须先存会话，后清记录。反过来，进程死在两者中间，两边都没有，又回到开头那种局面。`mini-pi` 靠订阅的先后来保证，存会话的监听者排在前面。

恢复补上的结果也会存进会话，然后照常接着跑。对循环来说，它和一次普通的运行没有区别。

到这里，工具结果已经不容易丢了。下一课换一个方向：有些结果，模型根本不需要看见。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/22-crash.ts           # 离线：真的 kill -9 一个 Agent，再恢复
node --test src/recover.test.ts

# 和真 Pi 比命令还活不活着，目录的准备见第 10 课
PI_DIR=/tmp/real-pi node lessons/22-crash.ts

# 三种措辞，最后的数字是每格次数
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/22-crash.ts 10
```

扣款和短信都是假的，只往临时目录的文件里写一行。最后那个实验会执行模型写的命令，没有沙箱。我跑的时候，它好几次执行 `ps` 查进程，于是这台机器上的进程列表，连同命令行参数，都当成工具结果发给了模型。命令行里写过密钥的机器，不要直接跑。gpt-5.4-mini 的数字是同一个实验跑两遍、每遍每格 10 次加起来的；`No result provided` 那一行两遍之间有差别，做完了的现场分别对 7 次和 9 次。模型都经过本地网关，数字来自 2026-12-28。

代码在 `src/recover.ts`。`src/cli.ts` 还没有接上它，直接用命令行时，现在的行为和 `pi` 一样，靠发送前补一条结果。

## 参考资料

- Pi 1.12.0，[`durable/src/harness/tool.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/harness/tool.ts#L228-L306)：执行前先记一笔，恢复时怎样决定重不重跑。
- Pi 1.12.0，[`durable/README.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/README.md)：哪些工作会恢复，连续崩溃几次就不再跑。
- Pi 1.12.0，[`ai/src/api/transform-messages.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/transform-messages.ts#L180-L203)：没有结果的调用在发送前怎样补齐。
- Linux 手册，[signal(7)](https://man7.org/linux/man-pages/man7/signal.7.html)：SIGKILL 不能被捕获或忽略。
