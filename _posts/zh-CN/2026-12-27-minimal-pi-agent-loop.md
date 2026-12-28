---
title: "用 Pi 实现最小 Agent Loop：三十行代码，加上五种结束方式"
description: "先手写一个能调用工具、能从错误里走回来、一定会停的循环，再换成 Pi 的 Agent，看框架替你做了什么、没做什么"
date: 2026-12-27 09:10:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: minimal-pi-agent-loop
permalink: /learn/agent-zero-to-one/minimal-pi-agent-loop/
categories: [AI]
tags: [ai-agent, agent-loop, pi, typescript]
image:
  path: /assets/img/minimal-pi-agent-loop/cover.webp
  alt: "小球沿着思考、动手、观察的环形轨道滚动，轨道上有一扇明显的出口闸门"
toc: true
---

从这一课起，后面几课都用同一个任务：做一个查 SQLite 官方文档的研究助手，回答这个问题。

> 三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？

WAL（Write-Ahead Logging）是 SQLite 的一种写入方式：改动先追加到一个日志文件，之后再合并回数据库，读写因此能同时进行。你不需要懂 SQLite，只要知道答案在官方文档里，而且一次搜索拿不全。

助手有两个工具：`search_docs` 按关键词返回文档标题，`read_doc` 按 id 读原文。它得先搜，看到标题后决定读哪篇，读完再决定够不够回答。每一步都取决于上一步的结果，这正是循环要做的事。

## 手写一个

去掉类型声明，核心就是这一段：

```ts
for (let turn = 1; turn <= maxTurns; turn += 1) {
  const reply = await models.complete(model, { messages }, { signal });
  messages.push(reply);

  if (reply.stopReason === "aborted") return end("aborted", turn);
  if (reply.stopReason === "length") return end("truncated", turn);
  if (reply.stopReason === "error") return end("error", turn);

  const calls = reply.content.filter((block): block is ToolCall => block.type === "toolCall");
  if (calls.length === 0) return end("done", turn);

  for (const call of calls) messages.push(await runTool(tools, call, signal));
}
return end("max_turns", maxTurns);
```

上一课的结论在这里直接用上了：模型不保存任何东西，所以它的回复和工具的结果都要放回 `messages`，下一轮再整份发出去。

模型说要调用工具，只是返回了工具名和参数，**真正执行的是你的程序**。后面讲到的权限检查，也都加在程序执行工具这一步。

## 工具失败，不要结束循环

`runTool` 里最要紧的是 `catch`：

```ts
try {
  const output = await tool.execute(call.id, validateToolArguments(tool, call), signal);
  const text = output.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
  return result(text, output.isError === true); // 有的工具不抛错，用 isError 说自己失败了
} catch (error) {
  // 工具失败要告诉模型，让它换参数或换路；不在这里结束整个循环
  return result(error instanceof Error ? error.message : String(error), true);
}
```

离线脚本里，我故意让模型第一次读错 id：

```text
→ search_docs({"query":"WAL network filesystem"})
← wal-concurrency: WAL: Concurrency
→ read_doc({"id":"wal"})
← 失败 Unknown id "wal". Valid ids: client-server, faq-concurrent, wal-checkpoint, …
→ read_doc({"id":"wal-overview"})
← source: https://sqlite.org/wal.html

结束原因：done，共 4 轮
```

它能走回来，靠的是报错里写了哪些 id 可用。如果只回一句 `Error`，模型拿不到线索，只能再猜一次。第 09 课会把错误信息单独展开讲。

## 停下来的五种方式

循环代码里最容易漏的是“什么时候停”。很多示例只写了第一种：

| 结束原因 | 发生了什么 | 程序该怎么办 |
| --- | --- | --- |
| `done` | 模型不再请求工具，直接给出回答 | 把回答返回给用户 |
| `max_turns` | 到了轮数上限 | 告诉用户没查完，不能把半截内容当结论 |
| `truncated` | 回复被长度限制截断 | 截断的工具参数可能不完整，不能执行 |
| `error` | 模型服务出错 | 由程序决定重试还是报错 |
| `aborted` | 用户取消 | 立即停，不重试 |

把上限改成 2 再跑一次，就能看到第二种：

```bash
node lessons/06-loop.ts 2
```

```text
结束原因：max_turns，共 2 轮
（没有结论）
```

**`done` 也只表示模型认为自己答完了，不代表答案正确。** 正确与否要靠引用核对和评估，那是第 17、23 课的事。

## 真实模型跑出来是什么样

接上 `gpt-5.4-mini`，它只用了 3 轮，比我写的脚本少一轮：

```text
→ search_docs({"query":"WAL shared network filesystem three machines sqlite"})
→ read_doc({"id":"wal-overview"})
→ read_doc({"id":"wal-concurrency"})
→ read_doc({"id":"faq-concurrent"})

结束原因：done，共 3 轮
不能。根据 SQLite 文档，WAL 模式要求所有访问数据库的进程都在同一台主机上……
```

第二轮里它一次要了三篇文档。一条模型回复可以带多个工具调用，所以代码里是 `for (const call of calls)`，不是只取第一个。每个工具调用都必须配一条结果，漏掉任何一个，多数模型服务都会直接拒绝下一次请求。

## 换成 Pi 的 Agent

看懂原理，这个手写版本就够了，但它没有流式输出，工具也只能一个接一个地跑。Pi 的 `Agent` 把这些都做好了：

```ts
const maxTurns = 8;
let turns = 0;
const agent = new Agent({
  initialState: {
    systemPrompt: "你查 SQLite 资料回答问题。先搜索再读原文，只根据读到的内容回答，并写出文档 id。",
    model,
    tools: [searchTool, readTool],
  },
  streamFn: models.streamSimple.bind(models),
  finishTurn: async () => (++turns >= maxTurns ? { action: "end" } : undefined),
});

agent.subscribe((event) => {
  if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") process.stdout.write(event.assistantMessageEvent.delta);
  if (event.type === "tool_execution_start") console.log(`→ ${event.toolName}(${JSON.stringify(event.args)})`);
});

await agent.prompt("三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？");
```

对照一下，谁负责什么：

| 事情 | 手写版 | Pi 的 `Agent` |
| --- | --- | --- |
| 维护消息、执行工具、把错误放回去 | 自己写 | 内置 |
| 流式输出、多个工具并行 | 没有 | 内置 |
| 执行前拦截 | 自己加 | `beforeToolCall` 钩子 |
| 中途取消 | 传入 `signal` | `agent.abort()` |
| **轮数上限** | `for` 的条件 | **没有，要自己在 `finishTurn` 里加** |

最后一行值得多看一眼。`Agent` 默认会一直转到模型不再要工具为止。模型如果反复搜同一个词，你就要反复付费。所以无论用哪个框架，先查清楚它的停止条件，再查别的功能。

## 什么时候不需要循环

如果步骤是固定的，例如“每次都搜一次、读第一篇、总结”，直接按顺序写死这三步更省、更好测。只有下一步取决于上一步的结果时，才需要循环。

下一课用同一组工具做个对比：只允许调用一次工具，和允许看完结果再决定，差别到底有多大。

## 参考资料

- [Pi `pi-agent-core` README](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md)：`Agent`、事件和 `finishTurn`。
- [SQLite：Write-Ahead Logging](https://sqlite.org/wal.html)：例子里的资料来源，SQLite 文档属于公有领域。
- [本课完整代码](https://github.com/HaloXie/HaloXie.github.io/tree/master/examples/agent-zero-to-one/lessons)：`06-loop.ts`、`06-agent.ts` 和 `src/loop.ts`。
