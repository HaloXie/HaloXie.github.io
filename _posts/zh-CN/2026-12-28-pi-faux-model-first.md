---
title: "实现 Pi Agent，第一个写的是假模型"
description: "真模型每次说的话都不一样，循环写错了也看不出来。先写一个按脚本回话的假模型，再定下一条约定：模型函数永远不抛错"
date: 2026-12-28 08:00:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-faux-model-first
permalink: /learn/build-pi-agent/pi-faux-model-first/
categories: [AI]
tags: [ai-agent, pi, testing]
image:
  path: /assets/img/pi-faux-model-first/cover.webp
  alt: "排练室里，演员对着一个按台词本念词的木偶练习接话，真正的对手演员还没到场"
toc: true
---

用户问：“这个项目现在是什么版本？”模型正在回答，刚吐出“现在是 1.”，网络断了。

我写的第一版循环是这样收场的：

```text
循环也跟着抛错：ECONNRESET；存下来的消息：0 条
```

已经显示在屏幕上的半句话没了，用户的问题也没了：这一版要等整次运行结束，才把新消息一起交出来存盘，中途抛错就一条都不剩。重新打开会话，像是从来没问过。

这个问题很难靠真模型发现。你没法让网络恰好在第四个字的时候断开，也没法让模型每次都先读错文件、再改对。所以从头重写时，我先写了一个假模型。

这个系列要从空目录写出一个能改代码的小 Agent，叫它 `mini-pi`。每写完一块，就对照 [Pi](https://github.com/earendil-works/pi) 1.12.0 的源码，看它多处理了什么。上一个系列讲怎么用 Pi，这一个讲它里面怎么做的。仓库里放的是写完的代码，每课会说明对应哪个文件。这一课演示假模型时要用到循环，循环下一课才写，先当它已经写好。

## 假模型按脚本回话

先说清**循环**是什么。程序把对话发给模型，模型要么直接回答，要么说“我要用 `read` 读某个文件”。读文件的是程序，它把读到的内容接在对话后面，再发给模型。这样一圈圈转，直到模型不再要工具。[最小 Agent Loop](/learn/agent-zero-to-one/minimal-pi-agent-loop/) 有一个能跑的例子。

循环眼里的模型只有一个样子：给它历史消息，它一段一段地吐出回答。

```ts
type ModelStream = (request: ModelRequest, signal?: AbortSignal) => AsyncIterable<StreamEvent>;
```

`AsyncIterable` 表示可以用 `for await` 一段段地取，来一段处理一段，不用等全部说完；最后一段带着完整的消息。历史里有三种消息：用户说的、模型说的、工具返回的。后两种长这样：

```ts
type AssistantMessage = { role: "assistant"; content: (TextBlock | ToolCall)[]; stopReason: StopReason; /* … */ };
type ToolResultMessage = { role: "toolResult"; toolCallId: string; content: string; isError: boolean; /* … */ };
```

真模型能放进这个位置，照着脚本念词的函数也能。写一段测试就像写剧本：

```ts
const model = fauxModel([
  reply(call("read", { path: "package.jsn" })),      // 故意读错文件名
  ({ messages }) => {
    const last = messages.at(-1);
    if (last?.role !== "toolResult" || !last.isError) throw new Error("错误没有传给模型");
    return reply(call("read", { path: "package.json" }));
  },
  reply("现在是 1.4.0。"),
]);
```

`fauxModel` 返回两样东西：`model.stream` 是交给循环的那个函数，`model.requests` 记着它每次收到了什么。

第二步写成了函数。它先检查自己收到了什么，再决定说什么。这样，“工具出错后，模型看得到原因”就成了一个能反复跑的测试：

```text
  user       这个项目现在是什么版本？
  assistant  read({"path":"package.jsn"})  [toolUse]
  toolResult 找不到 package.jsn  [失败]
  assistant  read({"path":"package.json"})  [toolUse]
  toolResult { "name": "demo", "version": "1.4.0" }
  assistant  现在是 1.4.0。  [stop]
  请求了 3 次，每次带的消息数：1、3、5
```

不联网，不要 key，几毫秒跑完。后面二十三课的循环、取消、压缩和崩溃恢复，都靠它制造那些真模型不肯配合的时刻。

Pi 也这样做。它的模型包里带着一个 [`fauxProvider`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/providers/faux.ts#L713)，736 行，是随包发布的正式代码。

## 假模型不能太好说话

假模型写得太顺，会把错误藏起来。我给它加了三条规矩。

**它要一点一点地说。** 默认每次只吐 4 个字符。如果一次给出整段话，界面处理“半个词”“半截参数”的代码就一次也跑不到。

**脚本念完了还来问，就报错。** 循环比预期多请求了一次，多半是停止条件写错了。要是它不报错，悄悄回一句“好的”，这个错误就混过去了。Pi 的假模型在这里返回的是 `No more faux responses queued`。

**记录请求时要拷贝。** 这一条是我踩过坑才加的。为了检查“第二次请求带了什么”，我把每次收到的消息数组存下来，跑完再看：

```text
  存引用：6、6、6
  存拷贝：1、3、5
```

三次请求明明带了 1、3、5 条消息，存引用时却全是 6 条。循环一直在往同一个数组里追加，我存下的是同一个数组的三个名字。照这份记录写测试，只会测到最后的样子，中间哪一步错了都看不出来。

## 约定：模型函数永远不抛错

回到开头的断线。最直接的写法，是让网络错误往外抛，循环再用 `try` 接住。

麻烦在于，抛出来的只有一个 `Error`。模型已经说了什么、有没有正在写的工具调用，都留在模型函数里面，跟着一起丢了。

所以我把约定改成：**模型函数不抛错。断网、限流、用户取消，也都照常给出最后一条消息，原因写在 `stopReason` 里。**

```ts
try {
  for await (const event of connection) {
    if (event.type !== "done") partial = event.partial;   // 随时记着说到哪了
    yield event;                                          // 交给循环一段
  }
} catch (error) {
  yield { type: "done", message: { ...partial, stopReason: "error", errorMessage: error.message } };
}
```

同样的断线，现在留下来的是：

```text
  user       这个项目现在是什么版本？
  assistant  现在是 1.  [error: ECONNRESET]
```

半句话还在，断在哪、为什么断，也都写着。界面可以显示它，会话文件可以存它，要不要重试由上层决定。循环只需要判断一次 `stopReason`，不用在每一层都准备 `try`。

这条约定在 Pi 里写在类型的[注释里](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L27-L32)：请求、模型或运行中出了错，都不许往外抛，必须写进返回的流里，最后一条消息的 `stopReason` 是 `error` 或 `aborted`。

## 约定会被违反，外面还要兜一层

注释拦不住人。Pi 允许使用者换上自己的模型函数，总有人会忘记。

Pi 的 `Agent` 在循环外面又包了一层：万一真的抛了错，就[补一条内容为空、`stopReason` 是 `error` 的模型消息](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L548-L564)，再把正常结束时该发的事件补发一遍（循环每走一步都会通知界面和存档，第 03 课会讲）。界面和存档看到的，仍然是一次有头有尾的运行。

它补不回那半句话，只能保证程序的状态不乱。两层各管一件事：**约定保住内容，兜底保住状态。** 只写兜底，就会回到本课开头，丢掉已经说出来的话。

`mini-pi` 没有加这层兜底。模型函数没有以 `done` 收尾，或者违反约定抛了错，错误会直接交给调用它的人。这属于模型函数写错了，开发时就该马上看到，不该被兜底盖过去。

## 哪些事假模型测不了

假模型按你写的剧本说话，所以只能验证程序，验证不了模型：

| 用假模型 | 用真模型 |
| --- | --- |
| 工具出错后，循环有没有把原因送回去 | 看到这个原因，模型会不会改对 |
| 取消以后，历史是否完整 | 提示词换一种写法，成功率变不变 |
| 半截参数到达时，界面会不会崩 | 不同厂商的接口，实际返回长什么样 |

右边这一列，后面的课会用真模型测，并写明跑了多少次。

假模型有了，下一课来写循环。它比你想的多一层：模型还在干活时，用户又说了一句话，这句话该放在哪里？

## 自己跑一遍

需要 Node.js 26 和 pnpm（没装过看 [pnpm 的安装说明](https://pnpm.io/installation)）。代码在仓库的 [`examples/build-pi-agent`](https://github.com/HaloXie/HaloXie.github.io/tree/master/examples/build-pi-agent) 目录：

```bash
git clone --depth 1 https://github.com/HaloXie/HaloXie.github.io.git
cd HaloXie.github.io/examples/build-pi-agent
pnpm install
node lessons/01-faux.ts
```

假模型在 `src/faux.ts`，66 行；全系列共用的类型在 `src/types.ts`。运行时只用 Node 自带的模块，Pi 的包只在和 Pi 作对比的脚本里用到。

## 参考资料

- Pi 1.12.0，[`packages/ai/src/providers/faux.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/providers/faux.ts)：Pi 自己的假模型。
- Pi 1.12.0，[`packages/agent/src/types.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L18-L38)：模型函数的约定。
- Pi 1.12.0，[`packages/agent/src/agent.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L548-L564)：循环抛错时的兜底。
