---
title: "Tool 的错误、重试、超时和结果语义：先弄清事情发生了没有"
description: "把工具失败分成四类，每一类对应不同的下一步，尤其是写操作超时后，为什么不能自动再试一次"
date: 2026-12-27 09:25:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: tool-errors-retries-timeouts
permalink: /learn/agent-zero-to-one/tool-errors-retries-timeouts/
categories: [AI]
tags: [ai-agent, tool-calling, retry, timeout, reliability]
image:
  path: /assets/img/tool-errors-retries-timeouts/cover.webp
  alt: "岔路口有四种不同的指示，中间一个封好的包裹被问号形状的云遮住，不知道有没有送达"
toc: true
---

假设 Agent 有一个“发布笔记”的工具。请求发出后，等了 30 秒没有响应。程序该不该再发一次？

如果是查询，再查一次没有坏处。发布就不一样了：服务可能早就写成功了，只是回复在路上丢了。再发一次，团队就会看到两条一样的笔记。换成付款，就是扣两次钱。

**失败分两种：确定没发生，和不知道发生了没有。这两种的处理方式正好相反，却经常被塞进同一个 `catch` 里。**

## 四类失败，四个下一步

第 06 课的循环把所有错误都原样交给了模型。这一课把它们分开：

| 类别 | 例子 | 程序做什么 | 告诉模型做什么 |
| --- | --- | --- | --- |
| `invalid` | 条数写了 500，上限是 50 | 不重试 | 改参数再调用 |
| `not_found` | 没有这篇文档 | 不重试 | 换一个 id，或者如实说没有 |
| `transient` | 读取时遇到 503 或超时 | 自动重试几次 | 已经试过了，跳过这个来源并说明 |
| `unknown_outcome` | 写入时超时 | **不重试** | 先查当前状态，不要再调用 |

分类依据只有两条：再试一次有没有可能成功，以及再试一次会不会造成重复。

## 重试由程序做，不由模型做

把 503 交给模型，它也会再调一次，但那要多付一次模型调用的钱，还多占一轮对话。等 200 毫秒再试这种事，程序做更快，也更便宜。

```ts
export async function withPolicy<T>(policy: Policy, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(policy.timeoutMs);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const stopped = new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true }));
    try {
      return await Promise.race([(async () => run(stop))(), stopped]); // 工具不理会信号，也到点就不等了
    } catch (error) {
      if (signal?.aborted) throw error; // 用户取消，不重试也不改写
      const failure = classify(error, policy, timeout.aborted);
      if (failure.kind !== "transient" || attempt >= policy.retries) throw failure;
      await new Promise((resolve) => setTimeout(resolve, (policy.backoffMs ?? 200) * 2 ** attempt));
    }
  }
}
```

`classify` 决定把错误归到哪一类，关键在最后三行：同样是超时，读操作归为 `transient`，写操作归为 `unknown_outcome`。

```ts
return policy.effect === "write"
  ? new ToolFailure("unknown_outcome", `${reason}. The write may or may not have happened; check before trying again.`)
  : new ToolFailure("transient", reason);
```

每个工具声明自己是 `read` 还是 `write`，其余不用操心：

```ts
const read: Policy = { effect: "read", timeoutMs: 300, retries: 2, backoffMs: 50 };
const write: Policy = { effect: "write", timeoutMs: 300, retries: 2 };
```

`write` 里写了 `retries: 2` 也不会生效。把这条规则放进公共函数，就不用指望每个写工具的人都记得。

## 模型看到的是一段说明

运行 `node lessons/09-tool-errors.ts`，不需要模型：

```text
读：前两次 503，第三次成功（153 ms）
ok，试了 3 次

读：参数不对（0 ms）
[invalid] limit must be between 1 and 50, got 500
Next: Fix the arguments and call again.

读：没有这篇文档（0 ms）
[not_found] No document "wal"
Next: Do not retry the same arguments. Try another id or report that it does not exist.

读：一直没响应（1055 ms）
[transient] no response within 300 ms
Next: Already retried. Continue without this source and say it was unavailable.

写：一直没响应（301 ms）
[unknown_outcome] no response within 300 ms. The write may or may not have happened; check before trying again.
Next: Do not call it again. Look up the current state first.
```

第一种情况，模型根本不知道失败过，它只看到成功的结果。

后几种情况，消息里除了原因，还有 `Next:` 一行。少了这一行，模型看到 `timeout` 最自然的反应就是再试一次，而那恰好是写操作最不该做的事。

看一下耗时。读操作一直没响应，总共等了 1055 毫秒：三次 300 毫秒的超时，加上 50 和 100 毫秒的等待。**设置重试时要算总时长**，超时 30 秒、失败后再重试 3 次，用户最多要等两分钟。

## 超时后要真的停下

`withPolicy` 到点就不等了，同时发出一个“该停了”的信号。工具如果没把这个信号传给 `fetch` 或数据库驱动，请求仍在后台跑，结果到了也没人要，连接却一直占着。

所以工具的 `execute` 要把这个 signal 一路往下传：

```ts
execute: async (_id, { id }, signal) => fetch(url, { signal })
```

写操作还要多想一步：客户端取消了，服务端不一定停。取消只表示“我不等了”，不表示“这件事没发生”，仍然要按 `unknown_outcome` 处理。

## 不要做的几件事

- **吞掉错误，返回空结果。** 模型会把“查询失败”当成“没有数据”，然后言之凿凿地告诉用户。
- **把完整的调用栈交给模型。** 它占上下文，还可能带出内部路径。日志里留全文，给模型一句话。
- **对 4xx 重试。** 参数错误试多少次都一样。`withPolicy` 不认识状态码，工具要自己把 4xx 抛成 `ToolFailure("invalid", …)` 或 `not_found`，否则会被当成临时故障重试。429 是例外，它属于临时故障，应该按响应里的 `Retry-After` 等待。
- **每一层都重试。** SDK 最多试 3 次，你的封装也试 3 次，外层任务再试 3 次，乘起来就是 27 次请求。先看看 SDK 默认做了什么，只留一层。

`unknown_outcome` 要求模型“先查当前状态”。可是查到了一条笔记，怎么知道它就是刚才那次写进去的？下一课用幂等键解决这个问题，另外还会加上人工审批。

## 参考资料

- [AWS Builders' Library：Timeouts, retries, and backoff with jitter](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter)：重试为什么会放大故障，以及退避与随机抖动。
- [MDN：AbortSignal.any()](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static)：合并用户取消和超时两个信号。
