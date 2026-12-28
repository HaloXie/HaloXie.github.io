---
title: "研究 Agent 项目（三）：规划、研究，以及 kill -9 之后接着跑"
description: "把运行过程记成一串只追加的事件，状态从事件里算出来；测试在每一条事件后面都断一次，确认重启后不重做、不重复"
date: 2026-12-27 10:50:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: research-agent-planner
permalink: /learn/agent-zero-to-one/research-agent-planner/
categories: [AI]
tags: [ai-agent, research-agent, event-sourcing, recovery]
image:
  path: /assets/img/research-agent-planner/cover.webp
  alt: "桌上六张卡片已经摆好，电线断开后，一盏灯照着下一个空位继续"
toc: true
---

真实模型跑到一半，我用 `kill -9` 直接杀掉进程。它刚读完三篇文档，存了两条证据。然后用同一个记录文件再运行一次：

```text
# 第一次，被杀掉之前
  拆成 3 个问题：……
  读了 wal-overview
  读了 faq-concurrent
  读了 wal-concurrency
  证据 e1 ← wal-overview
  证据 e2 ← faq-concurrent

# 第二次，接着跑
  证据 e3 ← wal-concurrency
  q1：有证据
  读了 wal-performance
  ……
```

没有重新规划，没有重读那三篇，证据从 e3 接着编号。

研究任务动辄几分钟，做成服务以后，每次发布新版本都会重启进程。**能不能接着跑，不是锦上添花，它决定了这几分钟的钱会不会白花。**

## 不保存“当前状态”，保存“发生过什么”

最容易想到的做法是把状态存成一个 JSON，每次改动后覆盖写入。它有两个麻烦：写到一半崩溃，整个文件就坏了；你也不知道状态是怎么变成现在这样的。

第一个麻烦可以亲手试一下。先猜，再拖动断电时刻：

<iframe src="/labs/power-cut/?embed=1" loading="lazy" title="写到一半断电：对比覆盖写和追加写各剩下什么" height="600" style="display:block;width:100%;max-width:100%;border:0;"></iframe>

[全屏打开实验](/labs/power-cut/)

换个做法，只记发生过的事，一件一行，永远往后追加：

```ts
export type RunEvent =
  | { type: "started"; goal: string; urls?: string[] }
  | { type: "planned"; questions: { id: string; text: string }[] }
  | { type: "source_read"; source: Source }
  | { type: "evidence_added"; evidence: Evidence }
  | { type: "question_closed"; questionId: string; status: "answered" | "no_evidence" }
  // …… 起草、核对、花费、中断、结束
```

当前状态由一个函数从头算出来：

```ts
export function reduce(events: RunEvent[]): RunState {
  const state: RunState = { goal: "", questions: [], sources: [], evidence: [], claims: [], spent: { turns: 0, tokens: 0 } };
  for (const event of events) { /* 按类型更新 state */ }
  return state;
}
```

这种做法叫**事件溯源**（Event Sourcing）。第 12 课的会话文件，其实已经是它的一个小例子。

这份记录在项目里有三个用处：恢复状态、在终端显示进度、下下课给网页推送实时进度。

## 崩溃时，最后一行可能只写了一半

追加写入比覆盖安全得多，但进程仍可能在一行写到一半时崩溃。所以加载时，如果最后一行末尾没有换行符，就把它丢掉：

```ts
const raw = readFileSync(path);
// 进程可能死在写一行的中途：没有换行结尾的最后一行不算数，截掉再继续
const complete = raw.lastIndexOf(0x0a) + 1;
if (complete < raw.length) truncateSync(path, complete);
```

不截断会更糟：下一条事件会接在半行后面，两条都读不出来。

写入的次序也有讲究：先落盘，再更新内存，最后通知订阅者。反过来，用户就可能看到一条重启后并不存在的进度。

## 恢复，就是跳过做完的

研究流程没有专门的“恢复模式”。每个阶段开始前都先看状态，做过就跳过：

```ts
if (store.state.questions.length === 0) { /* 规划 */ }

for (const question of store.state.questions.filter((q) => q.status === "open")) {
  if (budget.exhausted()) break;
  await investigate(question, options, budget);
  signal?.throwIfAborted();
}

if (store.state.claims.length === 0) { /* 起草 */ }
for (const claim of store.state.claims.filter((c) => !c.verdict)) { /* 核对 */ }
```

第一次运行和第十次恢复，走的是同一段代码。单独写一条恢复分支，平时没人走，真出事时多半是坏的。

有三处细节：

- **已经读过的资料直接用存下来的那一版**，引用时不看新下载的内容，否则前后引文可能来自两个不同的版本。
- **把已经存过的证据告诉模型**，避免它再抄一遍；真的重复提交，工具也会返回 `already saved as e1`。
- **预算接着算。** 要是重启就清零，一个反复崩溃的任务就能无限花钱。接着算的是轮数和 token；时间按每次启动重新计，因为停机的那段不该算进去。

## 在每一条事件后面都断一次

手动 `kill -9` 只试了一个时间点。测试把一次完整运行的记录，在每个位置都切开一次，末尾再补上半行坏数据，然后接着跑：

```ts
for (let cut = planned + 1; cut < lines.length; cut += 1) {
  appendFileSync(path, `${lines.slice(0, cut).join("\n")}\n{"type":"evide`); // 最后一行写了一半
  const store = new RunStore(path);
  const state = await run(store, script);
  assert.equal(state.finished?.reason, "complete", `断在第 ${cut} 条`);
  assert.equal(state.evidence.length, 1, `断在第 ${cut} 条时证据重复`);
}
```

离线回放不花钱，十几个断点几十毫秒就跑完。

## 规划：不要问用户没问的

规划的提示，第一版写的是“把研究目标拆成 1 到 4 个互不重复的问题”。用户只问了能不能用 WAL，真实模型却拆出三个，第三个是“如果不能用，有哪些替代方案”。

这多花了一倍的 token，最后的结论里还混进了几条用户没问的建议。改成下面这样之后，同一个研究目标，多半只拆出一个问题：

> 列出要回答研究目标必须查清的问题。一个问题就够时只给一个；目标没问的替代方案、背景、优化建议都不要加。

每个问题由一个单独的小循环去查，上下文互不相干，这就是第 16 课说的“外层计划，内层 ReAct”。模型查完要调用 `close_question`，说明是查到了还是没有。没存任何证据就想说“查到了”，工具会拒绝：

```ts
if (status === "answered" && !store.state.evidence.some((e) => e.questionId === question.id))
  throw new ToolFailure("invalid", "Record at least one quote before closing as answered");
```

## 这个方案的边界

一次运行对应一个文件，同一时刻只能有一个进程往里写。这对个人工具和单机服务足够了。要让多台机器共同处理任务，就把事件存进数据库，用唯一约束保证序号不重复，再加一个“谁正在处理”的租约。

证据齐了，状态也稳了。下一课写结论，并请一位评审来挑错。这位评审在第 17 课拿过满分，这次却让我返了工。

## 参考资料

- Martin Fowler, [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html)：用事件序列还原状态。
