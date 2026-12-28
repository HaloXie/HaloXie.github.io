---
title: "Working、Episodic、Semantic 与 Procedural Memory：四种记忆，四种忘法"
description: "先不谈向量数据库，用“什么时候写、什么时候取、什么时候失效”三个问题，把 Agent 的四类记忆分开"
date: 2026-12-27 09:50:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: agent-memory-types
permalink: /learn/agent-zero-to-one/agent-memory-types/
categories: [AI]
tags: [ai-agent, memory, context-engineering]
image:
  path: /assets/img/agent-memory-types/cover.webp
  alt: "四种不同的容器：可擦的白板、日记、有一张旧卡被划掉的卡片盒、盖了章的菜谱"
toc: true
---

假设你用研究助手已经大半年了。三月时，你让它记住过一件事：“我们只有 1 台机器。”

12 月，部署改成了 3 台机器共享网络盘。你再问能不能开 WAL，它翻出三月的记忆，告诉你可以。

它没有记错，**它只是没有忘掉。**

给 Agent 加记忆，多数教程从“怎么存、怎么搜”讲起。真正难的是另外两件：什么有资格写进去，什么时候该失效。按这两个问题一分，记忆自然就分成了几类。

## 四类记忆

这几个名字借自认知科学。不用背，看例子：

| 类型 | 记的是什么 | 研究助手的例子 | 什么时候失效 |
| --- | --- | --- | --- |
| Working（工作记忆） | 手上这件事的草稿 | 候选文档有两篇 | 任务结束就清空 |
| Episodic（情景记忆） | 发生过的一次经历 | 12 月 20 日那次只看标题就下结论，引用对不上 | 越旧越不参考 |
| Semantic（语义记忆） | 一条当前成立的事实 | 部署有 3 台机器，共享网络盘 | 有了新值就被取代 |
| Procedural（程序记忆） | 一套做事方法 | 先搜索，再读原文，每条结论附原句 | 有人批准才改 |

开头的错误出在语义记忆上：“1 台机器”应该在新值写入时被取代。如果全部存进同一个向量库，按相似度去搜，“1 台”和“3 台”两条记录看起来一样相关，模型只能猜。

## 事实：带来源，留历史

```ts
/** 同一个 key 有了新值，旧值标记为被取代，不删除，方便回查。 */
learnFact(fact: Omit<Fact, "supersededBy">) {
  if (!fact.source) throw new Error("没有来源的内容不能存成事实");
  const current = this.fact(fact.key);
  if (current) current.supersededBy = fact.at;
  this.#facts.push({ ...fact });
}
```

三个决定都有原因：

- **用 `key` 标明这条事实在说什么。** 比如给 `deploy.machines` 写入新值时，程序按 `key` 就能找到该取代哪一条，不用靠模型判断两句话是不是同一件事。
- **没有来源就拒绝写入。** 模型自己推断出的结论，存进去之后就和真事实分不清了。
- **旧值不删，只标记。** 以后有人问“三月时为什么说可以”，还查得到。

## 经历：只作参考，会过期

一次失败的教训很有用，但它是当时那个环境里的结论。例子里只取最近 30 天内、同一类任务的经历：

```text
episodes: [
  { at: '2026-12-20', task: 'research', outcome: 'failed',
    lesson: '只看标题就下结论，引用对不上原文' }
]
```

五月那条“搜索词用了中文，什么都没搜到”没有取出来。它可能早就不成立了，说不定搜索已经支持中文。

同样的教训反复出现，就说明它不该再当经历，应该升级成做法。

## 做法：会改变以后的每一次

程序记忆影响最大。一条事实写错了，错一个答案；一条做法写错了，以后每次任务都跟着错。

所以它的门槛最高，要有人批准：

```ts
setProcedure(name: string, steps: string, approvedBy: string) {
  if (!approvedBy) throw new Error("做法要有人批准");
  this.#procedures.set(name, { steps, approvedBy });
}
```

让 Agent 自己改自己的规则，听起来很聪明，风险也最大：它读到的一段网页文字，可能就此变成长期生效的指令。第 21 课会讲这类攻击。让它**提出**修改，由人来合并：它能帮着改规则，决定权还在你手里。

很多编程工具里的 `AGENTS.md`、`CLAUDE.md` 和 Skill，本质上就是程序记忆，用 Git 管理正合适：有历史、能评审、能撤回。

## 取用：按任务取，不要全倒进去

新任务开始时，示例程序只取三样东西：这类任务的做法、点名要的几条事实、近期的经历。记忆库里就算有一万条，进上下文的也只有这几条。

第 11 课的结论在这里同样成立：无关的记忆也是噪音，而且比资料更危险，因为模型会把它当成“关于这个用户的事实”。

## 从哪一类做起

不必四类都做。按项目里实际用上的先后，大多数是这样：

1. **工作记忆**：任务状态，做 Agent 就一定有。
2. **程序记忆**：一个放在仓库里的 Markdown 文件，成本几乎为零，收益往往最大。
3. **语义记忆**：用户反复重说同一件事时再加。先用一张带 `key` 的表，不急着上向量库。
4. **情景记忆**：有了足够多的任务记录，并且能证明它有帮助时，再加。

另外两件事一开始就要做好：让用户看到 Agent 记了什么，也能把它删掉。

我给自己的几个编程助手做过一套共用的记忆，踩过的坑写在[《给 Agent 接公共记忆：先管住写入，再谈越用越好》](/posts/general/hindsight-shared-memory/)里。

到这里，模型的输入、工具、历史、资料、记忆都齐了。接下来五课换个角度：同样这些零件，按什么方式组织起来干活。

## 参考资料

- Sumers et al., [Cognitive Architectures for Language Agents](https://arxiv.org/abs/2309.02427)：把这四类记忆用在语言 Agent 上的框架。
- [本课代码](https://github.com/HaloXie/HaloXie.github.io/blob/master/examples/agent-zero-to-one/src/memory.ts)：`src/memory.ts`，不需要模型就能运行。
