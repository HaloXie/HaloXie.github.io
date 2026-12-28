---
title: "Plan-and-Execute：先规划再执行，但计划要能被证据推翻"
description: "把计划存成一份数据，每做完一步只改剩下的部分；再看真实模型第一次为什么交回来一个文档 id 当答案"
date: 2026-12-27 10:00:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: plan-and-execute-with-pi
permalink: /learn/agent-zero-to-one/plan-and-execute-with-pi/
categories: [AI]
tags: [ai-agent, planning, plan-and-execute, structured-output]
image:
  path: /assets/img/plan-and-execute-with-pi/cover.webp
  alt: "计划板上第一行打了勾，后面一行正被擦掉，另一行新的正钉上去"
toc: true
---

ReAct 走一步看一步，容易在第一个问题上钻得太深。换个办法：先列出要查清哪几件事，再一件件做。

任务也换成需要综合判断的：“三台机器现在共享一块网络盘放 SQLite，判断要不要换方案，给出依据。”

一份看起来很合理的初始计划是：

1. WAL 能不能放网络盘？
2. 网络盘上 checkpoint 怎么调？

第 1 步查完，答案是“不能”。第 2 步顿时没有意义了：既然不能放，还调什么参数？该补上的是另一个问题：“多台机器写同一个库，官方建议用什么？”

**先规划，是为了不漏；能改计划，是为了不白做。** 只做前一半，Agent 就会认真地执行一份已经过时的清单。

## 计划是数据，不是一段话

如果计划只是模型写的一段文字，程序就不知道做到了哪一步。所以让它按固定结构提交：

```ts
const Step = obj({
  question: str({ description: "一个能靠文档回答的中文问题" }),
  keywords: str({ description: "English search keywords" }),
});
const Plan = arr(Step, { minItems: 1, maxItems: 4 });
```

生成计划时用的是 `askJson`，一个只有几行的小函数：让模型调用一个叫 `submit` 的工具来交卷，程序按 Schema 校验，不合格就把错误还给它，再试一次。这就是第 07 课说的“把 Tool Calling 当结构化输出用”。

上限 4 个也有用意。不设上限，模型很容易列出十几个听起来都有道理的问题。

## 每做完一步，只改剩下的

主循环很短：

```ts
while (remaining.length > 0 && done.length < maxSteps) {
  const [step, ...rest] = remaining;
  const docs = searchDocs(step.keywords, 2) /* 拼成 <doc> */;
  const finding = await askJson(caller, "只根据 <doc> 回答问题。资料里没有就把 found 设为 false，不要猜。", `${docs}\n\n${step.question}`, Finding);
  done.push({ question: step.question, ...finding });

  remaining = await askJson(
    caller,
    "根据已经得到的答案，更新剩下的问题：删掉已经没意义的，补上判断目标还缺的。够下结论了就交空数组。不要重复已完成的问题。",
    JSON.stringify({ goal, done, remaining: rest }),
    Remaining,
  );
}
```

（为了好读，省略了几处判空和打印。）

有三处约束不能省：

- **已完成的部分只读。** 模型只能交出“剩下的问题”，没有机会改写已经得到的答案。
- **执行步骤时看不到全局计划。** 每一步只拿到自己的问题和资料，上下文一直很小。
- **总步数有上限。** 允许补充问题，就有可能越补越多。

换上真实模型，它最初列了 4 个问题，第 2 步做完后，它把第 3 个删了：

```text
第 2 步  SQLite 文档中对 WAL 模式需要的文件锁、共享内存和文件系统语义有哪些要求？
  WAL 模式要求所有使用同一数据库的进程必须在同一台主机上……
  计划改为： [ '如果现有场景不适合用网络盘上的 SQLite，官方建议有哪些替代方案……' ]
```

被删的那个问的是“推荐或不推荐的部署方式”，前两步其实已经回答了。计划省了一步。

## 第一版交回来一个文档 id

上面是改过之后的版本。更早的第一版刚接上真实模型时，输出是这样的：

```text
第 1 步  In SQLite WAL mode, what are the documented requirements …?
  wal-overview

第 3 步  What failure or corruption risks are documented …?
  faq-concurrent 和 client-server
```

它搜到了正确的文档，却只把文档 id 当成答案交了上来。最后汇总的那一步拿到的是几个 id，没有内容，只好自己补，结论看上去还挺像样。

问题出在我的要求上：我只说“根据资料回答，写出文档 id”，没有规定每一步必须交出什么。改成结构化的中间结果后就好了：

```ts
const Finding = obj({
  found: bool(),
  answer: str({ description: "一句完整的中文结论；没找到就写缺什么" }),
  docId: str({ description: "没找到就留空字符串" }),
});
```

**步骤之间传递的内容，也是一种接口。** 人和人交接工作要说清楚交付什么，模型的步骤之间也一样。`found` 单独成一个字段，“没找到”就不会被写成一句模棱两可的话混过去。

这个版本仍有小毛病：最终结论里，它把出处写成了 `id: goal`，那是我传进去的字段名。最后一步没有校验引用是否存在，这个缺口在第 25 课的完整项目里补上。

## 和 ReAct 怎么选

| | ReAct | Plan-and-Execute |
| --- | --- | --- |
| 每次决定 | 下一步做什么 | 剩下的事有哪些 |
| 容易出的错 | 钻得太深，漏掉其他问题 | 计划过时，做无用功 |
| 上下文 | 越来越长 | 每一步都很短 |
| 用户能看到进度 | 难，不知道还剩几步 | 容易，本来就有清单 |
| 适合 | 排查问题、探索 | 能提前拆成几个子问题的任务 |

两者可以叠起来：外层是计划，每一步内部是一个小的 ReAct 循环。第 26 课的研究助手就是这样做的。

如果计划每次都一样，就不用让模型来写了，直接写成代码。

Agent 现在会查、会规划，也会交出一份像样的答案。可是谁来检查这份答案？下一课让另一个模型当评审，然后发现评审自己也需要被检查。

## 参考资料

- Wang et al., [Plan-and-Solve Prompting](https://arxiv.org/abs/2305.04091)：先规划、再逐步求解的研究。
- [LangChain：Plan-and-Execute Agents](https://www.langchain.com/blog/planning-agents)：怎样把规划与执行拆开，重新规划有哪几种做法。
