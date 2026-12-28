---
title: "研究 Agent 项目（一）：先定义什么叫做完，再选结构"
description: "用一份报告倒推出验收标准、数据结构和流程，决定哪些交给模型、哪些交给代码，以及第一版明确不做什么"
date: 2026-12-27 10:40:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: research-agent-spec
permalink: /learn/agent-zero-to-one/research-agent-spec/
categories: [AI]
tags: [ai-agent, research-agent, architecture, spec]
image:
  path: /assets/img/research-agent-spec/cover.webp
  alt: "机器还没组装，终点线和量规已经摆在图纸前面"
toc: true
mermaid: true
---

“做一个会查资料、写报告的 Agent。”这样的需求，一个下午就能做出一个看起来不错的演示：输入问题，出来一篇排版漂亮的长文。

然后你问自己：第三段那句话是从哪来的？它有没有漏查什么？跑到一半断了怎么办？答不上来，说明还没有定义什么叫做完。

最后五课把前面的零件装成一个完整项目。这一课不写 Agent，先把终点画清楚。

## 从最终产物倒推

先写一份理想的报告：

```text
# 三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？

状态：全部问题都有证据，结论都通过核对

## 结论
- 不能：WAL 不支持网络文件系统，使用同一个数据库的进程必须在同一台主机上。 [1]

## 出处
1. “All processes using a database must be on the same host computer;
   WAL does not work over a network filesystem.” — WAL: Overview
   （https://sqlite.org/wal.html），读取于 2026-12-27，内容指纹 04696bac243be3bd
```

照着它，就能列出系统必须保存的东西：

- 每条结论都能对应到证据，所以要有**结论**和**证据**两种记录；
- 证据是原句，所以要保存**读到的那一版原文**，网页以后改了也不影响核对；
- 有“状态”这一行，所以要记录**每个问题查清了没有**。

## 验收标准

每一条都能用测试或运行结果判断，没有“回答质量高”这种话：

1. 报告里每条结论至少有一条证据，证据必须是从原文里一字不差摘出来的句子。
2. 资料里没有的内容，明确写“没有查到”，不用模型自己的知识补。
3. 没通过核对的结论不进“结论”一节，单独列出并写明原因。
4. 进程随时被杀掉，重新运行能接着做，已经读过的资料不重读，证据不重复。
5. 找证据这一步的轮数、token、时间有上限，用完就停，并写明没查完。
6. 只读用户给出的网址，不跟着页面里的链接到处走。

有两条直接来自前面课程的教训：第 2 条对应第 23 课丢掉的 9 分，第 3 条对应第 17 课讲过的“引文是真的，结论是错的”。

## 四种结束状态

很多 Agent 只有“成功”和“报错”，真实情况要细一些：

| 状态 | 含义 | 用户该怎么看 |
| --- | --- | --- |
| `complete` | 每个问题都有证据，结论都通过核对 | 可以用，仍可点开出处复核 |
| `partial` | 有问题没查到，或有结论被拿掉 | 看清楚缺了哪一块 |
| `budget` | 预算用完，还有问题没查 | 缩小问题，或加预算再跑 |
| `interrupted` | 出错或被取消 | 不是终点，可以接着跑 |

`complete` 也只表示流程走完、核对通过，不保证资料本身是对的。

## 谁来做什么

第 01 课的老问题：谁决定下一步？

```mermaid
flowchart TB
  G["研究目标"] --> P["规划问题<br/>模型"]
  P --> R["逐题找证据<br/>模型循环 + 工具"]
  R --> D["起草结论<br/>模型"]
  D --> C["查引用<br/>代码"]
  C --> J["找多说的内容<br/>评审模型"]
  J --> O["生成报告<br/>代码"]
```

从规划到生成报告是固定的六步，由代码按顺序推进；只有“逐题找证据”这一步，事先定不下来要搜几次、读几篇，才交给一个 Agent 循环。

报告由代码根据数据生成，**不再让模型写一遍**。模型写的最后一稿，常常把核对过的句子又改了样，前面的核对就白做了。

### 换一个项目，也这样拆

拿《Hello Agents》里的旅行助手练一次手：输入城市、日期、偏好和预算，输出每天的行程。原书用了四个 Agent，按顺序查景点、查天气、找酒店、排行程，很适合用来学协作。如果目标是上线，我会对每一步再问一遍“谁决定下一步”：

| 步骤 | 交给谁 | 理由 |
| --- | --- | --- |
| 查天气 | 代码 | 城市和日期都有了，调一次接口就行 |
| 找景点 | 模型循环 + 工具 | “喜欢历史，但别太累”要换着关键词搜几次 |
| 找酒店 | 代码筛选 | 位置、价格、日期都是明确条件 |
| 排行程 | 模型 | 要在偏好、距离和天气之间取舍 |
| 算总价、查时间冲突 | 代码 | 有标准答案，不该让模型估 |

四个 Agent 变成了一个循环、一次模型调用和三段普通代码。验收标准也跟着清楚了：每个景点都能在搜索结果里找到，同一天的安排不重叠，总价等于各项之和。

## 数据结构

五种记录，字段只留用得上的：

```ts
export interface Source { id: string; title: string; url: string; text: string; hash: string; readAt: string }
export interface Evidence { id: string; questionId: string; sourceId: string; quote: string; finding: string }
export interface Question { id: string; text: string; status: "open" | "answered" | "no_evidence" }
export interface Claim { id: string; text: string; evidenceIds: string[]; verdict?: { ok: boolean; reason: string } }
export type EndReason = "complete" | "partial" | "budget";
```

顺着 `Claim → evidenceIds → sourceId → url`，每句结论都能一路查回网页。

## 第一版不做什么

写下来，免得中途越做越大：

- **不接搜索引擎。** 用户给网址，Agent 只在这几页里查。以后要接搜索服务，多写一种资料来源就行。
- **不用多 Agent。** 问题逐个研究，暂时没有并行的必要。
- **不做登录和多用户。** HTTP 服务只监听本机。
- **不读 PDF，不运行网页里的脚本。** 只处理静态 HTML 和纯文本。

整个项目不到 800 行，包括测试，代码在 [`research-agent/`](https://github.com/HaloXie/HaloXie.github.io/tree/master/examples/agent-zero-to-one/research-agent) 目录。先跑一遍离线版，对最终的样子有个印象：

```bash
node research-agent/cli.ts
```

下一课从最底层开始：怎样读网页，怎样保证每条证据都是原文里真有的话。

## 参考资料

- [Hello-Agents 第十三章：智能旅行助手](https://github.com/datawhalechina/Hello-Agents/blob/main/docs/chapter13/%E7%AC%AC%E5%8D%81%E4%B8%89%E7%AB%A0%20%E6%99%BA%E8%83%BD%E6%97%85%E8%A1%8C%E5%8A%A9%E6%89%8B.md)与[第十四章：自动化深度研究智能体](https://github.com/datawhalechina/Hello-Agents/blob/main/docs/chapter14/%E7%AC%AC%E5%8D%81%E5%9B%9B%E7%AB%A0%20%E8%87%AA%E5%8A%A8%E5%8C%96%E6%B7%B1%E5%BA%A6%E7%A0%94%E7%A9%B6%E6%99%BA%E8%83%BD%E4%BD%93.md)：两个完整项目的原始设计。
- [Anthropic：Building effective agents](https://www.anthropic.com/research/building-effective-agents)：固定流程和自主循环怎样取舍。
