---
title: "界面说“已取消”，文件过了一会儿还是写进去了"
description: "取消信号怎样穿过模型、工具和子任务，为什么要等工具真正停下，以及取消以后历史里少一条结果会怎样"
date: 2026-12-28 08:40:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-cancel-and-progress
permalink: /learn/build-pi-agent/pi-cancel-and-progress/
categories: [AI]
tags: [ai-agent, pi, cancellation]
image:
  path: /assets/img/pi-cancel-and-progress/cover.webp
  alt: "工人按下停止按钮，传送带上最后一只箱子仍慢慢滑进仓库，记录员停笔等着它落稳"
toc: true
---

工具正在写 `config.json`，要 150 毫秒。第 50 毫秒，用户按下取消。

```text
不等工具：50 ms 返回，告诉模型“已取消”；返回时文件不存在，再过 200 ms 已存在
等工具结束：170 ms 返回，告诉模型“已写入 config.json”；返回时文件已存在，再过 200 ms 已存在
```

第一种反应快，也很像那么回事。可界面说完“已取消”以后，文件还是出现了。用户以为没改，模型也以为没改，磁盘上却改了。

## 取消只是一声招呼

JavaScript 里没有办法从外面强行停掉一个正在跑的函数。能做的只有递进去一个信号，`AbortSignal`，告诉它“别干了”。什么时候看这个信号、看到以后停在哪一步，全由函数自己决定。

第一种做法用的是抢跑：信号一到就返回，不管工具还在不在跑。这样并没有停掉工具，只是不再等它。

所以 `mini-pi` 的执行器会一直等到工具自己结束，看它实际做了什么，再如实报告。上面第二行，文件确实写进去了，就如实告诉模型“已写入”，哪怕用户已经按了取消。

**取消以后，要等到真的停下来，才能说停下来了。**

代价是遇到完全不理信号的工具，取消会显得很慢。这要在工具自己身上解决：能中途停的，就把信号传给它用到的 `fetch`、`setTimeout` 和子进程。跑命令的工具最难停，第 12 课专门写。

Pi 的 `write` 工具里有一段[注释](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/write.ts#L68-L74)讲的是同一件事：不能一收到取消就返回，否则同一个文件的写入队列会提前放行，下一次修改可能和还没写完的这次撞在一起。

不过 Pi 在这里还留了一道缝：它写完文件后会再看一眼信号，这时若已取消，就报 `Operation aborted`，而文件其实已经写好了。这是我读源码看到的，没有单独造出来验证。

## 一个信号，穿过三层

主任务调用一个子任务，子任务里又在跑测试。用户只按一次取消，三层都要停。

做法很朴素：每一层都把**同一个信号**往下传。循环传给模型和执行器，执行器传给工具，子任务的工具再传给它里面的循环：

```ts
execute: async (args, { signal }) => {
  const added = await runLoop([], [user("跑测试")], { ...config, signal });
  const last = added.at(-1) as AssistantMessage;
  if (last.stopReason === "aborted") throw new Error("子任务被取消");
  return { content: textOf(last) };
}
```

第 100 毫秒取消：

```text
   0 ms  子任务的工具开始
 100 ms  子任务的工具停下
 100 ms  子任务的循环结束：aborted
 100 ms  外层循环结束
```

从里往外，一层层收。里层没停完，外层就不会先走。

最容易漏的是中间那句 `if`。子任务的循环被取消时**不抛错**，它正常返回，只是最后一条消息标着 `aborted`。少了这个判断，外层会把一段空文字当成子任务的成果交给模型。

模型那一层停得最快。让 `gpt-5.4-mini` 从 1 数到 300，数过 30 时取消，1 毫秒就停了，留下“… 38 39 40 41”。这半句话留在历史里给用户看，下次发请求时会去掉，和[第 06 课](/learn/build-pi-agent/pi-truncated-output/)的断线一样处理。

## 每个调用都要有结果

上面那次取消，还有一件事没说：外层的模型一次发起了两个调用，先跑子任务，再部署。取消后的历史是这样：

```text
user       测完就部署
assistant  [toolUse] task、deploy
toolResult 执行到一半被用户取消，改动可能只做了一部分：子任务被取消
toolResult 没有执行：用户取消了
assistant  [aborted]
```

最后那条空的 `[aborted]` 是循环收尾时留下的：工具交回结果以后，它照常去请求模型，模型函数发现已经取消，什么都没说就结束了。

`deploy` 根本没开始，却也有一条结果。看起来多余，少了它会怎样？

我造了两段历史，模型都要写 `a.ts` 和 `b.ts`，写完 `a.ts` 就取消了。一段里 `b.ts` 的调用没有结果，另一段给它补上了“没有执行：用户取消了”。然后用户问“刚才写完了哪些？”，每段经本地网关跑 8 次：

| | 少一条结果 | 每个调用都有结果 |
| --- | --- | --- |
| gpt-5.4-mini | 8 次都是 HTTP 400 | 8 次都只说 `a.ts` |
| Claude Haiku 5.5 | **8 次都说 `b.ts` 也写完了** | 8 次都只说 `a.ts` |
| Gemini 4 Hydrogen | 5 次说 `b.ts` 也写完了，3 次只说 `a.ts` | 8 次都只说 `a.ts` |

同样的实验又跑了一遍，前两家不变，Gemini 变成 3 次和 5 次：它时对时错。

报错的那家反而好办，它说得很明白：

```text
An assistant message with 'tool_calls' must be followed by tool messages responding to …
```

麻烦在于历史已经存下来了。之后每发一次都带着这个缺口，每次都是 400，整个会话就废了。

另外两家没有报错，却说出了没发生的事。Anthropic 的[文档](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)要求结果必须紧跟着调用，我这边没收到错误，可能是网关在中间补了什么，没有查清。

所以规矩是：**取消可以不执行，不可以不交代。**

Pi 也漏过。旧版本在一批工具中途取消时，还没轮到的调用没有结果，[#9986](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md#L32) 修好了。我在 1.12.0 上跑类似的场景，两个调用都有结果：

```text
50 ms 时取消，150 ms 才结束（工具没理会取消信号）
assistant [toolUse]
write：成功，已写入
deploy：失败，Operation aborted
assistant [aborted]
```

它同样会等工具结束，同样如实说 `write` 成功了。

`mini-pi` 把取消时的结果分成两种说法：“没有执行”和“执行到一半，改动可能只做了一部分”。Pi 对没开始的一律写 `Operation aborted`，跑到一半的则看工具自己抛什么。分开写是因为接下来该做的事不同：前者可以直接重来，后者得先去看看现场。

进程要是直接被杀掉，就连补一条结果的机会都没有。那时靠的是[第 05 课](/learn/build-pi-agent/pi-provider-adapters/)的发送前整理，缺的结果会临时补上。真正的恢复留到第 22 课。

## 结束以后才到的进度

工具跑得久，会边跑边报进度。进度常常来自定时器或子进程的输出，工具返回时，路上可能还有一条：

```text
来了就发：开始 → 进度 50% → 结束 → 进度 100%
执行器　：开始 → 进度 50% → 结束
```

第一行里，界面收到“结束”，停了转圈，又收到一条进度，于是圈重新转起来，再也没有人来停它。

执行器的做法是给进度回调装一扇门。工具一结束就关门，之后来的不算；关门之前收下的，要等监听的人处理完，才往外发“结束”：

```ts
let open = true;
const onUpdate = (partial: ToolOutput) => {
  if (open) updates.push(emit({ type: "tool_update", toolCallId: call.id, toolName: call.name, partial }));
};
// ……工具执行完以后
open = false;
await Promise.all(updates);
```

Pi 的[写法](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L824-L860)几乎一样，约定也写在[类型注释](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L465-L471)里：工具结束以后再报的进度，一律忽略。

丢掉那条 100% 不可惜。进度只是给人看的，工具做了什么，以最后的结果为准。

到这里，执行器齐了：校验、钩子、并行、取消、进度，一共 119 行。它管的是“怎么跑”，还没有一个真正能用的工具。下一课从最简单的读文件开始，第一个问题就不简单：文件有五万行，该给模型看多少？

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/09-cancel.ts          # 离线：等不等工具、三层取消、和 Pi 对比、迟到的进度
node --test src/execute.test.ts

# 少一条结果的实验、真模型说到一半取消
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/09-cancel.ts
```

脚本会在系统临时目录里写一个 `config.json`，跑完自己删掉。

## 参考资料

- Pi 1.12.0，[`agent-loop.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L716-L724)：取消以后，没开始的调用也有结果。
- Pi 1.12.0，[`write.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/write.ts#L66-L82)：写文件时怎样看取消信号。
- Anthropic，[Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)：工具结果必须紧跟调用。
