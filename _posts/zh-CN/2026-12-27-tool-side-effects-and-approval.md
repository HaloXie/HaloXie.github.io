---
title: "副作用、幂等、审批、并行和取消：给会改变世界的工具加护栏"
description: "用一个发布笔记的工具说明：同一件事怎样只做一次，批准为什么要绑定具体内容，以及哪些工具不能并行"
date: 2026-12-27 09:30:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: tool-side-effects-and-approval
permalink: /learn/agent-zero-to-one/tool-side-effects-and-approval/
categories: [AI]
tags: [ai-agent, idempotency, human-in-the-loop, tool-calling]
image:
  path: /assets/img/tool-side-effects-and-approval/cover.webp
  alt: "带绿色封印的文件通过闸门，内容被改过的另一份文件因为封印对不上被拦住"
toc: true
---

设想研究助手查完资料，要把结论发布到团队的笔记板。它先把内容给你看：

> WAL 不能跨网络文件系统使用。

你点了批准。结果它发布的是另一句：

> WAL 可以跨网络文件系统使用。

批准是真的，发布也确实走了审批，但你批准的不是这一份。只记“用户同意发布”的审批，挡不住这种情况。

这一课给写操作加三道护栏：**批准绑定内容、重复提交只生效一次、写操作不并行。**

## 批准的是这一份内容

先给每次写入算一个键。它由“哪个任务、标题、正文”一起算出来，任何一个字变了，键就变了：

```ts
export const idempotencyKey = (taskId: string, title: string, body: string) =>
  createHash("sha256").update(JSON.stringify([taskId, title, body])).digest("hex").slice(0, 16);
```

用户批准时，记下的是这个键。执行前，程序用模型这次给的参数重新算一遍，对不上就拦下：

```ts
beforeToolCall: async ({ toolCall, args }) => {
  if (toolCall.name !== "publish_note") return undefined;
  const { title, body } = args as PublishArgs;
  return approved.has(idempotencyKey(taskId, title, body))
    ? undefined
    : { block: true, reason: "Not approved: this exact content was not approved by a human." };
},
```

`beforeToolCall` 是 Pi 在执行工具之前调用的钩子。只要返回 `block: true`，工具就不会运行，拦下的理由会作为工具结果交给模型。

键一定要由程序计算。让模型自己带一个 `approved: true` 参数，等于让申请人自己盖章。

## 同一件事只做一次

上一课留下一个问题：写操作超时后，怎么知道它到底有没有成功？

有了上面的键，答案就简单了：拿同一个键去查，或者干脆再提交一次，由存储保证同一个键只写入一次。这种“做一次和做多次结果相同”的性质，叫**幂等**。

```ts
publish(note: Note): "created" | "already_exists" {
  const path = join(this.dir, `${note.key}.json`);
  try {
    writeFileSync(path, JSON.stringify(note), { flag: "wx" }); // wx：文件已存在就失败，由文件系统保证只写一次
    return "created";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return "already_exists";
    throw error;
  }
}
```

这里没有先查“存不存在”再写。查和写是两步，两个请求可能同时查到“不存在”，然后都写进去。`wx` 把两步合成一步，数据库里对应的做法是唯一索引。

离线脚本让模型依次做三件事：提交获批的内容、把同一份再提交一次、改掉内容后再提交：

```text
执行  created (key d1b392dbaac681ed)
执行  already_exists (key d1b392dbaac681ed)
拦下  Not approved: this exact content was not approved by a human.
笔记板上共 1 条
```

换成真实模型后，它自己写了一份措辞不同的内容，没有获批，被拦了下来，笔记板上还是 0 条。护栏不需要猜模型这次会写什么，对不上就不放行。

如果调用的是别人的服务，先看文档里有没有幂等键。很多支付接口支持在请求头里带一个，同一个键重复请求会返回第一次的结果。如果接口不支持，超时后只能先查询，查不清就交给人处理。

## 哪些工具可以并行

模型一轮可以要求调用多个工具，Pi 默认会并行执行，读文档时能省不少时间。写操作就要小心了：两个工具同时改一份文件，后写的会盖掉先写的。

给写工具标上 `sequential`，包含它的那一批工具就会逐个执行：

```ts
const publish: AgentTool<typeof parameters> = {
  name: "publish_note",
  // ……
  executionMode: "sequential", // 有写操作的这一批工具逐个执行，不并行
```

| 工具 | 并行 | 自动重试 | 执行前确认 |
| --- | --- | --- | --- |
| 搜索、读文件 | 可以 | 可以 | 不需要 |
| 写自己的草稿 | 不行 | 有幂等键时可以 | 一般不需要 |
| 发布、发邮件、付款、删除 | 不行 | 有幂等键时可以 | 需要，并绑定内容 |

“有幂等键时可以”的前提，是服务那边真的按键去重。上一课的 `withPolicy` 为了稳妥，对写操作一律不重试；要放开，得先确认这一点，再给它加一个开关。

判断要不要确认，看两点：别人会不会看到，以及能不能撤回。每一步都弹窗，人很快会闭着眼点“同意”，审批就失去了作用。把确认留给少数不可逆的动作，别的靠权限和沙箱限制。

## 取消之后，要说清做到哪一步

用户点取消时，Agent 可能处在三种状态：

1. **还没开始写**：直接停，什么都没发生。
2. **正在写**：信号传到了，但服务端可能已经写完。按上一课的 `unknown_outcome` 处理，用幂等键核对。
3. **已经写完**：取消不会自动撤回。要撤回，就得另写一个补偿动作，例如删除笔记，而这个动作本身又是一次写操作。

界面上不要一律显示“已取消”。写成“已停止，其中 1 条笔记已经发布”，用户才知道接下来要不要处理。

## 上线前检查

给 Agent 新加一个写工具之前，逐条过一遍：

- 它声明为 `write` 了吗？超时后会不会被自动重试？
- 同一份内容提交两次，结果是一条还是两条？
- 用户批准时看到的，和真正执行的，是同一份内容吗？
- 执行失败、被拦、结果未知，日志里分得清吗？

工具部分到这里结束。模型现在有手有脚，也有护栏。下一课回到它的输入：规则、资料、历史都要占上下文，放多少才合适。

## 参考资料

- [Stripe：Idempotent requests](https://docs.stripe.com/api/idempotent_requests)：支付接口怎样用幂等键处理重复请求。
- [Pi `pi-agent-core` README](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md)：`beforeToolCall` 与 `executionMode`。
- [Node.js：File system flags](https://nodejs.org/api/fs.html#file-system-flags)：`wx` 标志的含义。
