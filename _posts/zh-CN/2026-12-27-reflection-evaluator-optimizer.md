---
title: "Reflection 与 Evaluator-Optimizer：评审模型放过了那条错误结论"
description: "引文是真的，结论是错的，评审模型 10 次都判它通过。拆开看什么该用代码查、评审的问题该怎么问，以及评审自己怎么测"
date: 2026-12-27 10:05:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: reflection-evaluator-optimizer
permalink: /learn/agent-zero-to-one/reflection-evaluator-optimizer/
categories: [AI]
tags: [ai-agent, evaluator, reflection, llm-as-judge]
image:
  path: /assets/img/reflection-evaluator-optimizer/cover.webp
  alt: "尺子量出引文和原文一致，旁边的眼镜却发现结论上多出了一小块原文没有的橙色"
toc: true
---

第 12 课留下过一条错误结论：

> **结论**：从 3.22.0 起，满足条件时 WAL 数据库可以放在网络盘上只读使用。
>
> **引文**：Beginning with version 3.22.0, a read-only WAL-mode database file can be opened if the -shm and -wal files already exist or those files can be created or the database is immutable.

引文一字不差，确实出自官方文档。但它讲的是以只读方式打开数据库的条件，**一个字都没提网络盘**。

我新起一次模型调用当评审，把结论和引文交给它，问：“引文能不能推出结论？”问了 10 次，10 次都说能。

再加一个评审，是最常见的“提高质量”的办法。这次的结果说明，评审自己也得先过关。

## 两个名字，差在谁来检查

- **Reflection（反思）**：模型回头检查自己刚写的东西，再改。
- **Evaluator-Optimizer（评审—优化）**：一个负责写，另一个负责按标准检查，不合格就退回去改。

让模型在同一段对话里检查自己，效果往往不好。它刚写下的推理还在上下文里，很容易顺着原来的思路再确认一遍。有研究发现，没有外部反馈时，让模型自我纠正推理题，准确率反而可能下降。

所以评审至少要做到两点：**看不到作者的推理过程，只看结论和证据；有明确的判断标准，不问“你觉得怎么样”。**

上面那次评审两点都做到了，还是错了。

## 能用代码查的，不要问模型

先做最便宜的一步。引文是不是真的出现在文档里，字符串比对就能回答：

```ts
export function checkQuote({ docId, quote }: Claim): string | undefined {
  const doc = readDoc(docId);
  if (!doc) return `文档 ${docId} 不存在`;
  if (flat(quote).length < 20) return "引文太短，证明不了结论";
  if (!flat(doc.body).includes(flat(quote))) return `引文不在 ${docId} 里`;
  return undefined;
}
```

例子里有一条结论是对的，但引文被模型悄悄改写过：`SQLite checkpoints the log every 1000 pages by default.` 读起来很像原文，但原文里没有这句。代码当场拦下，不花一次模型调用，每次结果都一样。

剩下代码判不了的，也就是“真引文能不能支持这个结论”，才交给模型。

## 换一种问法

我准备了 6 条带标准答案的结论，三条该通过，三条该拒绝，比较三种问法：

1. **整体判断**：引文能不能推出结论？
2. **逐条件找依据**：把结论拆成一个个条件，每个都从引文里抄出对应的原文。
3. **找多说了什么**：列出结论里有、引文里没有的内容。

每条各跑 5 次，满分 30：

| 问法 | gpt-5.4-mini | gpt-5.5 | gemini-4-hydrogen |
| --- | ---: | ---: | ---: |
| 整体判断 | 25 | 30 | 25 |
| 逐条件找依据 | 27 | 30 | 30 |
| 找多说了什么 | 30 | 20/20（未跑完） | 20/20（未跑完） |

> `gpt-5.5` 是请求时写的名字。12 月 28 日复查，本地网关收到这个名字后，实际由 `gpt-5.6-terra` 回答。27 日运行时没有记下响应里的型号，所以本文写 `gpt-5.5` 的数字，请读成“比小模型强一档的模型”。

后两个“未跑完”，是因为我给每次测试设了 100 秒上限，最后两条没来得及跑。

看合计会漏掉重点，丢的分都集中在单独一条上：

- `gpt-5.4-mini` 整体判断丢的 5 分，全是开头那条网络盘结论，5 次都放过。
- `gemini-4-hydrogen` 丢的 5 分，是把一条**正确**结论连续 5 次判成不支持。

同一种问法，一个模型太松，另一个太严。只看“25/30，还不错”，两个问题都看不见。

“找多说了什么”效果好，道理也讲得通：问“能不能推出”，模型会去找相似之处，而这条结论和引文确实有一大半重合；问“多了什么”，它只能去找不同。

另外，“逐条件找依据”这一行并不稳定。同一个小模型，前一次每条跑 10 次时只得了 40/60。**只跑一次就下结论，很可能是在给运气排名。**

## 退回去改，要限次数

检查出问题后，把具体原因交给作者去改：

```text
写 → 代码查引文 → 评审找多出来的内容 → 有问题就退回，标明错在哪一处
```

退回时要写明“引文没有提到网络盘”，不要只写“不通过”。只知道不通过，作者会把整段换个说法，再交一次。

再加两条限制：最多退回一两次；第二次还不过，就删掉这条结论，或者标成“未证实”交给人。无限循环多半会把话改得越来越含糊，直到评审挑不出毛病，那也就没有信息量了。

## 什么时候值得加评审

多一次评审，就多一份费用和等待。先问三个问题：

- **能说清什么叫合格吗？** 说不清，评审也只能凭感觉打分。
- **错误漏出去的代价大吗？** 草稿不必，发给客户的报告值得。
- **评审测过吗？** 至少准备十条带标准答案的例子，该过的和该拦的各一半。

第三条最常被省掉。本课的 `lessons/17-judge-eval.ts` 就是一个可以直接改的模板，把 `samples` 换成你业务里真实出过的错。

上面这六条样本能暴露问题，但证明不了没有问题。第 27 课会把这里得了满分的问法放进完整项目，那时它会犯一种这六条里没有的错。

## 参考资料

- Huang et al., [Large Language Models Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798)：没有外部反馈时自我纠正的局限。
- Zheng et al., [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena](https://arxiv.org/abs/2306.05685)：用模型当评审时的常见偏差。
- [Anthropic：Building effective agents](https://www.anthropic.com/research/building-effective-agents)：Evaluator-Optimizer 的适用条件。
