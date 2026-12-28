---
title: "Session、历史消息和 Context Compaction：压缩给模型看的，留下原来的"
description: "把会话写成只追加的文件，压缩时只多写一行摘要，进程重启后接着聊；再看一个摘要救不回来的错误"
date: 2026-12-27 09:40:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: sessions-history-compaction
permalink: /learn/agent-zero-to-one/sessions-history-compaction/
categories: [AI]
tags: [ai-agent, session, context-compaction, memory]
image:
  path: /assets/img/sessions-history-compaction/cover.webp
  alt: "一长串纸条折成一张摘要卡片放在前面，原来的纸条完整留在后面的抽屉里"
toc: true
---

我和研究助手聊了三轮。第一轮约定“每条结论后面都标出处”，后两轮各贴了一篇文档来问。输入 token 是这样涨的：

```text
输入 39 token：可以，我之后回答 SQLite 相关问题时，每条结论后面都会用括号标注出处 id。
输入 731 token：不能，WAL 要求所有进程在同一台主机上共享内存……（wal-overview）
输入 1062 token：默认在语句成功结束后且 WAL 文件达到 1000 页或更大时触发……（wal-checkpoint）
```

三轮就从 39 涨到了 1062。继续聊下去，迟早要删掉一些历史。可是删哪些？从头删，第一轮的约定最先没了。

办法是把旧对话总结成一小段，再接着聊。这叫 **Compaction（压缩）**。想法简单，出错的地方都在细节里：摘要写在哪、从哪里切、总结失败了怎么办。

## 会话和上下文，是两样东西

很多实现直接把数组里的旧消息换成摘要。这样做，原始记录就没了：摘要漏了什么，谁也查不出来。

更稳妥的做法是分开：

- **Session（会话）**：发生过的一切，只往后追加，永远不改。
- **Context（上下文）**：这一轮发给模型的内容，每次从会话里算出来。

压缩只改变“怎么算”，不碰原始记录：

```ts
/** 发给模型的副本：最近一次摘要 + 摘要之后的原文。 */
view(): Message[] {
  const summary = this.#entries.findLast((entry) => entry.type === "summary");
  if (!summary) return this.messages;
  return [
    { role: "user", content: `<earlier_conversation_summary>\n${summary.text}\n</earlier_conversation_summary>`, timestamp: 0 },
    ...this.messages.slice(summary.upTo),
  ];
}
```

会话存成一个文件，每行一条 JSON。压缩就是在文件末尾多写一行：“前 4 条的摘要是……”。进程崩了再启动，把文件从头读一遍，状态就回来了，不需要另外保存“压缩到哪了”。

## 从哪里切

不能在任意位置切。假设第 7 条是模型要求调用工具，第 8 条是工具的结果。从中间切开，留下的结果找不到对应的请求，多数模型服务会直接报错。

最简单的安全规则是**只在用户消息前面切**。一轮用户提问引出的工具调用和结果，会整个落在同一侧：

```ts
export function safeCut(messages: Message[], keep: number): number {
  for (let index = messages.length - keep; index > 0; index -= 1) if (messages[index]?.role === "user") return index;
  return 0;
}
```

它的局限也很明显：如果 Agent 在一次提问里自己跑了一百步，中间没有用户消息，就找不到能切的地方。遇到这种长任务，要按工具调用成对地切，或者先清掉旧的工具结果。

## 摘要要写什么

只说“总结一下上面的对话”，模型会写成一段流水账。例子里，压缩时给模型的提示词是：

> 把上面的对话压成要点：用户提出的约定、已确认的结论和出处、还没解决的问题。不要写新的结论。

前三项各保住一类信息，丢了哪类都会出问题：约定丢了，后面的回答变样；结论和出处丢了，要重查一遍；未解决的问题丢了，任务会悄悄少做一块。

写压缩逻辑时，还要处理另外两个细节：

- **每次都从原始消息重新总结**，不在旧摘要上再做摘要。反复转述，细节会一层层丢掉。它也有上限：旧消息自己就超过窗口时，摘要请求也放不下，要先分段总结，再合起来。
- **总结失败，就什么都不写。** 下一轮照常发送原文，再找机会压缩。最糟的结果是多花点 token，不会丢历史。

把开头那段对话压缩一次，再新建一个 `Session` 对象，只给它文件路径，模拟进程重启：

```text
压缩：true；原始消息 6 条，发给模型 3 条
重启后继续，输入 448 token：不能，WAL 不能用于网络文件系统……（wal-overview）
```

输入从一千多降到 448，第一轮的约定也还在：结论后面标了出处。

## 摘要会把错误也留下来

再看一眼重启后那句回答的完整版：

> 不能，WAL 不能用于网络文件系统……**但从 3.22.0 起，满足条件时某些只读 WAL 场景可以打开。**（wal-overview）

后半句放在这里会误导人，好像网络盘上只读就没事。查原文，3.22.0 那段讲的是另一件事：没有写权限时，满足什么条件能以只读方式打开数据库，和网络盘毫无关系。

这句误导人的话在第二轮就出现了，还带着正确的出处。压缩时，它作为“已确认的结论”写进了摘要，于是重启后又说了一遍。

这里有两个教训：

1. **摘要不负责纠错。** 它会把错误压得更短、说得更肯定。结论要在写进会话之前核对，不能等到压缩时。
2. **有出处不等于出处支持这句话。** 这个例子我会在第 17 课拿来考评审模型，结果有点意外。

## 什么时候压

常见做法是到窗口的某个比例就触发。更好的时机是**一件事做完之后**：任务的中间状态多，摘要很容易漏；做完之后，要留的只有结论。能让用户自己选时机更好，Claude Code 的 `/compact` 就是这样。

如果产品要支持很长的对话，还要考虑分层保留、缓存命中和压缩效果的评估，我在[《Agent 长对话怎么压缩》](/posts/general/long-conversation-context-compaction/)里写过完整的方案。

历史管好了，资料又该什么时候放进来？下一课比较两种接入检索的方式。

## 参考资料

- [Anthropic：Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)：Compaction 一节。
- [SQLite：Read-Only WAL-Mode Databases](https://sqlite.org/wal.html#readonly)：3.22.0 那段话的原文。
