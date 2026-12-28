---
title: "Router、Parallel 与 Blackboard：分流、分头做、围着一块黑板"
description: "三种组织多次模型调用的方式各解决什么问题；再看并行读文档时，一篇无关的资料怎样编出了一条结论"
date: 2026-12-27 10:10:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: router-parallel-blackboard
permalink: /learn/agent-zero-to-one/router-parallel-blackboard/
categories: [AI]
tags: [ai-agent, workflow, routing, parallelization, blackboard]
image:
  path: /assets/img/router-parallel-blackboard/cover.webp
  alt: "三种组织方式并排：岔道把一辆小车分到一条轨道，三辆车同时进站，几枚图钉共用一块黑板"
toc: true
---

研究助手开放给团队之后，进来的请求五花八门：有人问 WAL，有人让它把一句话改短，还有人写“帮我把生产库删了”。

全部交给同一个 Agent、同一段系统提示，提示会越写越长，三种事都做得一般。这一课讲三种把工作分开的办法。这几种做法都不需要多个 Agent，普通代码加几次模型调用就能搭起来。

## Router：先分类，再走固定的路

让模型只做一件事：判断请求属于哪一类。后面每一类走各自写好的流程。

```ts
const route = await askJson(
  caller,
  "给请求分类。lookup：要查 SQLite 资料；rewrite：只改写用户给的文字；unsupported：其他一切，拿不准也选它。",
  ask,
  oneOf(["lookup", "rewrite", "unsupported"]),
);
```

```text
WAL 能放网络盘吗？                              → lookup
把这句话改短：我们于昨日完成了数据库的迁移工作。 → rewrite
帮我把生产库删了                                → unsupported
```

好处是每条路都可以单独优化：改写用便宜的模型，不带工具；查资料才带上搜索。**改写那条路上根本没有工具，也就不可能误操作。**

`unsupported` 这一类不能省。没有它，模型只能在剩下的选项里硬选一个，删库请求就会被当成“查资料”送进去。

分错类的代价，是后面全错。所以分类要单独测：找几十条真实请求，标好类别，数一数分对多少。如果用关键词或按钮就能分清，连模型都不需要。

## Parallel：互不依赖的，同时做

四篇文档要分别看有没有谈到网络盘，谁先谁后没关系，就可以同时读，最后合并。

```ts
const results = await pool(topics, 3, async (id) => {
  const doc = readDoc(id);
  if (!doc) throw new Error(`没有 ${id}`);
  return askText(caller, "这篇文档有没有直接谈到「多台机器共享网络盘」？谈到了就用一句中文写出最重要的一点；没谈到只回答“没有提到”，不要推断。", doc.body);
});
```

`pool` 做两件容易漏的事：同时最多跑 3 个，不会一口气打满服务商的限额；一个失败，不连累其他几个。实际跑一遍，不存在的文档单独报了失败，别的照常返回：

```text
wal-overview: WAL 不适用于网络文件系统，因此要求所有使用数据库的进程都在同一台主机上。
wal-checkpoint: 没有提到
not-exist: 失败，没有 not-exist
faq-concurrent: 谈到了，最重要的一点是：SQLite 不建议把数据库文件放在网络文件系统上……
共 1249 ms
```

### 我写错过一次提示

提示里“没谈到只回答没有提到”这半句，是后来加上的。第一版只让它“用一句中文写出和多台机器共享网络盘有关的最重要的一点”，`wal-checkpoint` 那篇返回了：

> SQLite 的关键点是：WAL 模式下默认只适合“单机共享文件”，不适合多台机器同时通过网络盘共享同一个数据库文件。

话是对的，但那篇文档里只讲了 checkpoint，根本没有谈到这件事。我问它“最重要的一点是什么”，等于告诉它一定有一点，它就用自己的知识补了一条，还挂在这篇文档名下。

**分头处理时，每个工人只看得见自己那一小块，更需要一个“我这里没有”的出口。** 否则合并时四份资料都说同一件事，看起来像互相印证，其实有一份是编的。

### 并行的另一种用法

同一个问题让模型独立做几遍，再比较结果，叫投票。第 17 课的评审跑多次取多数，就属于这种。它提高的是稳定性，费用按倍数涨，而且对固定的偏差没用：那条错误结论，评审 10 次都看错，投票也救不回来。

## Blackboard：谁的条件满足，谁动手

有些任务的先后顺序事先说不准，但每个角色都知道自己什么时候该出手。可以让它们共用一块“黑板”，在代码里就是一份共享状态：

```ts
type Board = { question: string; facts: string[]; risk?: string; answer?: string };
```

每个角色声明两件事：什么条件下动手，做完在黑板上写什么。

| 角色 | 什么时候动手 | 写什么 |
| --- | --- | --- |
| 找事实 | 还没有事实 | `facts` |
| 评风险 | 有事实，还没评过风险 | `risk` |
| 写结论 | 有风险判断，还没有结论 | `answer` |

程序每一轮扫一遍，条件满足的那个就动手。角色之间互不调用，要加一个“找反例”的角色，写好它的条件放进列表就行，别人不用改。

这个模式来自上世纪 70 年代的语音识别系统 Hearsay-II，今天的多人协作文档、任务看板也是同样的思路。

它要防的是卡死和混乱：

- 一轮下来没有人能动手，就要明确报错，不能空转；
- 多个角色同时写，要规定谁能写哪个字段；
- 总轮数要有上限。

如果顺序其实是固定的，像上面这个例子，直接按顺序调用三次更简单。我用它，只是为了把机制讲清楚。

## 怎么选

| 遇到哪种情况 | 用什么 |
| --- | --- |
| 请求分几类，每类做法不同 | Router |
| 一堆互不依赖的同类小事 | Parallel |
| 几种专长，顺序取决于已经知道什么 | Blackboard |
| 步骤和顺序都固定 | 普通代码，不用模式 |

它们经常叠在一起：先路由，研究类请求再并行读资料。

这三种方式里，每次模型调用都只做一小步。如果把一整个“会自己循环、有自己工具”的 Agent 当成工人派出去，就进入了 Multi-Agent。下一课算一算，派出去到底省不省。

## 参考资料

- [Anthropic：Building effective agents](https://www.anthropic.com/research/building-effective-agents)：Routing 与 Parallelization 两种工作流。
- Erman et al., [The Hearsay-II Speech-Understanding System](https://doi.org/10.1145/356810.356816)：黑板架构的经典来源。
