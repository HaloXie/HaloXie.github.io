---
title: "PromptCode、ModelConfig 与路由：一次请求谁决定什么"
description: "从调用方契约出发，区分 Prompt 版本、模型配置和受限路由，建立 PromptWeave 第一阶段的最小执行边界。"
date: 2026-10-04 12:00:00 +0800
lang: zh-CN
page_id: promptweave-routing-boundaries
permalink: /learn/promptweave/promptweave-routing-boundaries/
categories: [AI]
tags: [prompt-engineering, ai-infrastructure, routing, software-architecture]
image:
  path: /assets/img/promptweave-routing-boundaries/cover-image2.webp
  alt: "调用方提交路由事实，PromptCode、ModelConfig 和受限规则共同选择执行方案"
toc: true
---

> **系列导读 · PromptWeave 第 2 篇**
>
> 上一篇划定调用方、配置系统与网关的责任边界。本篇继续讨论：一次请求由谁决定使用哪套 Prompt 和模型？
{: .prompt-info }

当前实现边界先说清楚：Phase 1 只实现 `promptCode` 直调；`scenarioCode` 属于 Phase 2。本篇提前介绍它，是为了说明未来如何增加场景选择，不代表它已经上线。

仍然使用同一个设计场景。解题产品已有一份稳定 Prompt，但希望在数学题上使用另一种模型，在网页端和移动端使用不同通道，还要给一小部分请求做实验。

例如，一次网页端数学题请求提交 `subject=mathematics`、`platform=web` 和 `assignmentKey=stable-user-key`。把选择逻辑交给已发布规则，系统就能记录“是哪条规则选中了哪个 ModelConfig”。

选择模型需要理解业务，但这是否意味着配置系统必须接管业务上下文？先区分两件事：谁知道请求的事实，谁维护可发布的选择规则。

![讨论仅凭题目无法知道平台等路由事实，再区分提供事实与选择方案](/assets/img/promptweave-routing-boundaries/dialogue-question.webp)

![通过数学题和网页端的例子说明事实驱动规则选择，并追问缺失字段为何不能猜测](/assets/img/promptweave-routing-boundaries/dialogue-understanding.webp)
_配图：gpt-image-2。两图连续阅读，沿气泡顺序跟随讨论。_

**调用方提供归一化后的事实，配置系统根据已发布规则选择方案；选择能力不意味着它可以自行补全业务上下文。**

把所有选择都写进业务代码，会让入口逐渐堆满 if-else；把完整业务对象交给配置系统，又会让它依赖业务数据。两者之间的边界，是双方约定哪些事实可以参与选择，以及事实缺失时怎样处理。

## 两种入口，解决两种需求

第一阶段只需要 `promptCode`：调用方明确指定一个 Prompt。Phase 2 再增加 `scenarioCode`，让场景规则选择方案。两者不能同时提交：

| 入口 | 适用场景 | 系统如何处理 |
|---|---|---|
| `promptCode` | 指定 Prompt 的稳定入口 | 仍按当前已发布快照解析 Prompt revision、route target 和备用绑定 |
| `scenarioCode` | 按规则选择完整方案 | 读取 Scenario release，选择主方案和备用方案 |

保留 `promptCode` 很重要：已有调用方可以继续使用原契约，不会因为引入实验就被迫迁移。`scenarioCode` 也不改变 PromptAsset 的身份，它只是增加了一层“选择哪套执行方案”的入口。

## 调用方提交事实，系统负责有限选择

调用方可以提交已有实验标签、平台、学科和稳定分桶标识：

```json
{
  "routingContext": {
    "experimentTags": ["exp_x"],
    "subject": "mathematics",
    "platform": "web",
    "assignmentKey": "stable-user-key"
  }
}
```

这些字段是路由事实，不是完整业务对象。PromptWeave 不读取任意 header，也不查询业务数据库来猜缺少的字段。

第一阶段的规则只允许有限操作：相等、集合包含、条件组合、优先级和稳定分桶。系统按优先级检查规则；优先级相同时按声明顺序检查，并选择第一条匹配项。规则不能执行 JavaScript 或任意表达式，也不能携带凭据。

请求缺少规则所需字段时，按已发布规则定义的缺失字段策略处理，并记录原因；需要分桶却没有 `assignmentKey` 时，不能临时随机分配。默认 target 必须存在，具体缺失字段策略属于路由契约的一部分。这个限制牺牲了一点灵活性，却保住了可解释性。

### 分桶看起来只是取余数，有两处容易错

“稳定分桶”的意思是：同一个用户，每次来都进同一组。做法是把用户标识算成一个固定的数，再除以 100 取余，余数小于 50 进 A 组。随机数做不到这一点，同一个人这次在 A、下次在 B，看到的回答忽好忽坏，结果也没法归到任何一组。

第一处容易错的是**同时跑两个实验**。一个试新 Prompt，一个试新模型，各占一半用户。我用 10 万个虚构用户算了一下，进了第一个实验的人，有多少也进了第二个：

| 拿什么算余数 | 同时进第二个实验的比例 |
| --- | ---: |
| 只用用户标识 | **100%** |
| 实验名 + 用户标识 | 49.8% |

只用用户标识时，同一个人的余数永远不变，两个实验选中的是**同一批人**。效果变好了，分不清是 Prompt 的功劳还是模型的功劳。加上实验名，两次分组就互不相干。Google 在 2010 年的一篇论文里写过同样的办法：每一层实验算余数时，把这一层的编号也放进去。

第二处是**扩大流量**。先给 10% 的用户，没问题再扩到 20%：

| 扩量方式 | 原来那 10% 的人还在组里 |
| --- | ---: |
| 余数门槛从 10 提到 20 | 100% |
| 重新随机抽 20% | 20.2% |

重新抽签，八成的老用户会突然退回旧方案。所以规则里要保存的是“门槛是多少”，不是“抽中了谁”；调用方提交的 `assignmentKey` 也必须长期不变，用会话编号代替用户标识，就等于每次都重新抽签。

这也解释了为什么缺少 `assignmentKey` 时不能临时随机：随机一次，这条记录就永远说不清该算在哪一组。

## ModelConfig 为什么要和 Prompt 分开

Prompt 描述“告诉模型什么”，ModelConfig 描述“通过哪个服务和模型发送”。两者分开有两个直接收益：

1. 换模型不需要复制一份 Prompt；
2. 同一份 Prompt 可以在不同场景里使用不同模型配置。

Provider 决定底层协议，ModelConfig 再记录模型、通道和上游映射。`channel` 不能同时承担账号分组的含义；第一阶段只保留 `default` 和 `gateway` 两个通道，后续如果需要账号分组，再增加独立字段。

最终，一次请求的最小选择链是：

```text
调用方事实
  → PromptCode / ScenarioCode
  → 已发布路由规则
  → Prompt revision + ModelConfig
  → ExecutionPlan
```

这个链条回答了“谁决定什么”：调用方提供事实，规则决定选择，Prompt revision 和 ModelConfig 决定具体执行，业务代码不需要复制配置逻辑。

下一篇会继续处理这条链的失败路径：**主调用失败后，怎样确保备用调用仍然是已经验证过的方案？**

## 参考资料

- Tang et al., [Overlapping Experiment Infrastructure: More, Better, Faster Experimentation](https://research.google.com/pubs/archive/36500.pdf)（Google，2010）：分层实验与带层编号的分桶。
- 分桶数据的计算脚本：[examples/promptweave/simulate.mjs](https://github.com/HaloXie/HaloXie.github.io/blob/master/examples/promptweave/simulate.mjs)，用 `node simulate.mjs` 运行。