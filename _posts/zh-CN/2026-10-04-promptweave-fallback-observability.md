---
title: "主调用失败后，怎样进入一条可信的备用路径"
description: "用一个模型失败场景说明为什么 fallback 必须显式绑定版本，以及 runId 如何让一次执行可以被还原。"
date: 2026-10-04 14:00:00 +0800
lang: zh-CN
page_id: promptweave-fallback-observability
permalink: /learn/promptweave/promptweave-fallback-observability/
categories: [AI]
tags: [prompt-engineering, reliability, observability, ai-infrastructure]
image:
  path: /assets/img/promptweave-fallback-observability/cover-image2.webp
  alt: "主模型失败后，系统沿着已绑定的备用版本继续执行，并在同一个运行 ID 下记录尝试"
toc: true
mermaid: true
---

> **系列导读 · PromptWeave 第 3 篇**
>
> 上一篇说明请求如何选中 Prompt 和模型。本篇继续讨论：主调用失败后，系统应该怎样恢复？
{: .prompt-info }

本篇仍然讨论架构设计，不代表 fallback 已经在生产环境上线。

假设数学题请求选中了 `Prompt A@v3 + Model A`。模型上游返回可重试错误。工程师最容易想到的办法是“换一个模型再试一次”，但这个动作没有回答三个问题：换的是哪份 Prompt？新模型的输入格式验证过吗？这次组合是否属于当前发布版本？

备用模型能返回内容，并不能说明这次恢复沿用了验证过的组合。更换模型时，输入兼容性、Prompt 和触发条件也需要一起考虑。

![从换一个可用模型的建议追问输入和 Prompt 是否兼容，发现备用组合不能临时拼接](/assets/img/promptweave-fallback-observability/dialogue-question.webp)

![讨论预先固定备用版本和触发策略，并通过缺少必填参数的反例明确输入校验失败不能转备用](/assets/img/promptweave-fallback-observability/dialogue-understanding.webp)
_配图：gpt-image-2。两图连续阅读，沿气泡顺序跟随讨论。_

**备用路径要预先固定并验证；失败发生时，系统按触发策略进入这条路径，而不是临时寻找一个能返回内容的模型。**

这里的区别不仅是先后顺序。预先绑定才能核对执行了什么，触发策略才能说明为什么允许切换；输入本身不合法时，切换模型并不能修复请求。

## fallback 不是另一个模型名

备用路径应该在发布时绑定完整版本：

```text
main:     Prompt A@v3 + Model A
fallback: Prompt A-backup@v2 + Model A-backup
```

绑定关系至少需要包含备用 Prompt revision、ModelConfig revision 和触发策略。触发策略规定哪些错误可以进入备用路径、最多尝试几次，以及已经输出部分流式内容时是否允许切换。

fallback 不一定要换 Prompt。这里使用独立的 backup Prompt，只是为了展示最完整的绑定关系。

这条规则很窄，但它解决了最严重的问题：**主调用失败时，系统只能进入已经被当前发布版本允许的路径。**不允许静默替换 Provider、模型或 Prompt。

一个逻辑请求和它的模型尝试应当分开记录：

```text
runId
├── attempt 1: main Prompt A@v3 + Model A
└── attempt 2: fallback Prompt A-backup@v2 + Model A-backup
```

调用方看到的是一次请求；系统在同一个 `runId` 下按顺序保留两次并列尝试。这样报表既能回答“这个场景最终成功率是多少”，也能回答“备用调用消耗了多少 token”。

## 有备用，不等于多一个 9

很多人加备用方案时心里有一笔账：主方案 1% 失败，备用也是 1% 失败，两个都坏的机会是万分之一。

这笔账只在两者**各坏各的**时候成立。实际上它们常常共用同一个网关、同一把密钥、同一份输入。只要有一部分失败来自共同原因，结果就完全不同：

| 主方案的失败里，有多少来自共同原因 | 主备都失败 |
| ---: | ---: |
| 0% | 0.010% |
| 10% | 0.108% |
| 50% | 0.502% |

只要一成的失败是共同原因，两个都坏的机会就放大约 10 倍；到一半时，加了备用也只少了一半失败。所以挑备用方案，先别比哪个模型更强，**先看它和主方案共用了什么**。换个模型名、仍走同一个网关，挡得住模型本身出错，挡不住网关出错。

### 每一层都重试，会乘起来

另一个常见做法是“每一层都多试几次，更稳”。SDK 试 3 次，网关试 3 次，业务代码再试 3 次。上游一直失败时，用户点一下，最底层收到的是：

| 有几层在重试（每层最多试 3 次） | 上游收到的请求 |
| ---: | ---: |
| 1 | 3 |
| 2 | 9 |
| 3 | 27 |

上游本来就是因为太忙才失败，这时送去 27 倍的请求，只会让它更起不来。Google 的 SRE 手册举过同类例子：三层各重试 3 次（连第一次共 4 次），一次点击变成 64 次数据库访问。它的建议是只在一层重试，再给整个服务设一个重试上限，超了就直接失败。

所以触发策略里的“最多尝试几次”，必须是**整个请求的总预算**，SDK、网关和备用方案一起花这一份，而不是各有各的。

### 反对意见：干脆不要备用

亚马逊有一篇文章，标题就叫“避免使用 fallback”。理由很实在：备用路径平时不走，出事才走，所以很难测试；里面的 bug 会潜伏几个月，偏偏在最忙的那一刻发作，还常常让故障更严重。

我同意它说的风险，没有照搬它的结论。亚马逊推荐的替代办法是把主路径做得更可靠，可是模型服务不在我们手里，做不到。能做的是它给的另一条建议：**让备用路径平时也一直在跑**，把“出事才用的 fallback”变成“随时能切的 failover”。

放到这里，就是平时固定分一小部分真实请求给备用方案，看它的成功率、耗时和回答质量。一条从没承接过真实请求的备用路径，发布时应该标成“未验证”，和没有备用一样看待。这一条 PromptWeave 还没有实现。

## 校验必须发生在模型请求之前

Prompt revision 声明变量和输入格式。运行时先检查必填项、类型、空值和素材格式，再渲染模板；变量使用 {% raw %}`{{name}}`{% endraw %}，不会扫描任意 `{...}`，避免误判 JSON、LaTeX 或自然语言。

```mermaid
flowchart TD
  V{输入校验} -->|通过| M{主调用}
  V -->|失败| R[记录并返回]
  M -->|成功或不启用备用| R
  M -->|满足触发策略| B[校验并执行备用]
  B -->|成功或失败| R
```

输入校验失败不能进入模型调用，更不能进入 fallback。否则备用路径只是把同一个坏输入再发送一次。

## runId 让失败可以被解释

每次执行至少记录：

- 使用的 ReleaseSnapshot、Prompt revision 和 ModelConfig revision；
- 匹配的规则、分桶结果和路由决定；
- 每次尝试的触发原因、错误类别、耗时和 token；
- 最终结果，以及是否由 fallback 返回。

调试页面也调用同一套执行引擎，只额外标记 `runType=debug`。这样调试结果和真实请求使用同一套选择与校验逻辑，不会出现“调试能跑、线上走另一条路径”。

这些记录用来查清：失败发生在选择、输入校验、主调用还是备用调用？当时使用的配置是否属于已发布快照？

下一篇会把这条执行链交付到测试和生产：**为什么发布与回滚必须以完整快照为单位，而不是分别改几个字段？**

## 参考资料

- Google, [Site Reliability Engineering：Addressing Cascading Failures](https://sre.google/sre-book/addressing-cascading-failures/)：多层重试的乘法效应与重试预算。
- Amazon, [Avoiding fallback in distributed systems](https://builder.aws.com/content/3EuS9Sakq7L3VLQIF3qzfMfke1Y/avoiding-fallback-in-distributed-systems)：反对 fallback 的理由，以及改成 failover 的办法。
- 本篇两张表的计算脚本：[examples/promptweave/simulate.mjs](https://github.com/HaloXie/HaloXie.github.io/blob/master/examples/promptweave/simulate.mjs)。