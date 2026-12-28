---
title: "Supervisor、Handoff 与 Multi-Agent：主对话省了三分之二，总账多了一倍"
description: "同一个任务，单 Agent 和派三个子 Agent 各跑五次，看上下文隔离换来了什么、又付出了什么"
date: 2026-12-27 10:15:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: supervisor-handoff-multi-agent
permalink: /learn/agent-zero-to-one/supervisor-handoff-multi-agent/
categories: [AI]
tags: [ai-agent, multi-agent, subagent, orchestration]
image:
  path: /assets/img/supervisor-handoff-multi-agent/cover.webp
  alt: "整洁的中央书桌只收到三张摘要卡片，三张小桌子上各自堆满了书"
toc: true
---

任务是分别查清三件事，再汇总：WAL 能不能放网络盘、checkpoint 默认何时触发、多台机器访问同一个库官方建议用什么。

我让同一个模型用两种办法做。第一种，一个 Agent 自己查完；第二种，主 Agent 不碰资料，把三个问题分给三个子 Agent，只收结论。各跑 5 次：

| | 主对话最后一次输入 | 总输入 |
| --- | ---: | ---: |
| 单 Agent | 2045 token（1985–3206） | 3273 token（2734–5948） |
| 派 3 个子 Agent | 673 token（629–731） | 6094 token（5297–8520） |

前面是中位数，括号里是最少和最多。

10 次的结论都对，唯一的瑕疵出在派出去的那组：有一次，汇总里把“多台机器”写成了“两台或更多 Windows 机器”，范围缩小了。原文除了提到 Windows，还说只要是很多台电脑隔着网络同时访问，都该避免，但主 Agent 手里只有交回来的那一句，没法发现。

派出去之后，主对话小了三分之二，总账多了将近一倍。只跑一次还看不到另一件事：两种做法的**总账都很飘**，单 Agent 最多的一次是最少的两倍多，派出去的是 1.6 倍，因为搜几次、读几篇由模型自己定。做预算要按最多的那次算。派出去以后稳定的只有主对话，5 次都在 750 token 以内。

**这次实验里，Multi-Agent 省下的是主上下文，多花的是总 token。** 要不要用，看你更怕窗口装不下，还是更在意花费。

## 为什么主对话会变小

单 Agent 读过的每篇原文都留在自己的上下文里，后面每一轮都要带着走。子 Agent 读完原文，只交回一句结论、一个文档 id 和一句引文，原文留在子 Agent 自己的上下文里，不占主对话的空间。

任务越长，差别越大。资料只有几篇时，省下的那点还不够付额外的开销；要读几十个文件时，单 Agent 的窗口可能早就满了，派出去的好处才真正显出来。

总账变多的原因也很直接：每个子 Agent 都要重新读一遍系统提示和工具说明，各自搜索，主 Agent 还要多花几轮分派和汇总。

总账一定会变多吗？先猜，再换一种读法试试：

<iframe src="/labs/subagent-cost/?embed=1" loading="lazy" title="子 Agent 花费实验：先猜，再拖动资料份数和长度，对比主对话和总 token" height="622" style="display:block;width:100%;max-width:100%;border:0;"></iframe>

[全屏打开实验](/labs/subagent-cost/)

关键在单 Agent 怎么读。资料能一次读完，派人总是更贵；只能一份一份读，前面读过的原文每次都要重发，读上几份，总账就反过来了。所以算账之前，先看这些资料能不能一起读。

## 最难的是把任务交代清楚

子 Agent 看不到主对话。为了让主 Agent 记住这一点，代码里把提醒直接写进工具参数的说明：

```ts
const parameters = obj({
  task: str({ description: "One self-contained question. The assistant cannot see this conversation, so include all needed background." }),
});
```

没有这句提醒，主 Agent 很容易写出“查一下第二个问题”，子 Agent 完全不知道第二个是什么。

交代任务和给同事派活差不多，至少要有四样：要查什么、为什么查（用来判断什么算有用）、已经知道什么、交回来是什么格式。这里的格式是“一句中文结论、文档 id、一句英文原文”，主 Agent 拿到引文就能核对，不必只信结论。

## 权限跟着角色给

```ts
// 子 Agent 只拿到读工具，拿不到 ask_researcher，所以不会一层层往下派
const run = await runLoop({ models, model, system: reader, goal: task, tools: [searchTool, readTool], maxTurns: 6, signal });
```

三个限制各防一种事故：

- **工具只给够用的**：子 Agent 只能读，写错了也不会改坏东西。
- **不能再派人**：否则一个任务可能裂成几十个 Agent。
- **单独的轮数上限和取消信号**：轮数上限防止子 Agent 没完没了地查；用户取消时，子 Agent 也要跟着停。

## Supervisor 和 Handoff

刚才这种，主 Agent 始终负责，子 Agent 做完把结果交回来，叫 **Supervisor（监督者）**。

还有一种是把整个对话转交出去，之后由接手的 Agent 直接和用户说话，叫 **Handoff（移交）**。客服场景很典型：前台弄清楚是退款问题，就转给退款专员，前台不再参与。

| | Supervisor | Handoff |
| --- | --- | --- |
| 谁对用户负责 | 一直是主 Agent | 移交后换人 |
| 上下文 | 子 Agent 只拿到任务 | 接手的人需要看到前面的对话 |
| 适合 | 分头调研、要汇总 | 流程分阶段，每段规则和工具都不同 |
| 典型问题 | 主 Agent 转述时走样 | 来回踢皮球，或者漏交了信息 |

用 Handoff 时，要限制移交的次数，并让程序保证同一时刻只有一个 Agent 在负责。

## 看着是三个人，后台可能只调用了一次模型

《Hello Agents》里有个“赛博小镇”项目：像素风的办公室里，工程师张三、产品经理李四、设计师王五各忙各的，玩家可以走过去聊天。看上去是三个 Agent，实际有两种跑法：

- **玩家找张三说话**：调用张三自己的 Agent，带着他的角色设定、记忆和对玩家的好感度。
- **平时的自言自语**：后台每 5 分钟调用一次模型，一次写好三个人的台词，存起来，玩家还没开口时就显示它们。

第二种只有一次调用，效果反而更连贯，因为三句台词是一起写的，李四可以接上张三正在查的 bug。**角色是给人看的，Agent 是运行时的单位，两者不必一一对应。**只要不需要各自的记忆、工具和权限，几个角色就可以合在一次调用里。

小镇里还有一份大家共用的状态：每个人在哪、忙不忙。玩家开始对话时，程序把张三标成“忙”，结束后再改回来，别的玩家这时来找他，只会收到“正在与其他玩家对话”。这件事由程序管，没有让几个 Agent 互相商量，因为模型可能忘记，也可能两边同时答应。凡是“同一时刻只能有一个”的规则，都该这样交给代码。

## 该不该拆

常见的错误是按“岗位”拆：产品经理 Agent、程序员 Agent、测试 Agent，轮流发言。看着像公司，每次交接却都要丢掉一些上下文，写代码的人反而不知道需求里那句关键的话。

更实用的标准是看**工作本身能不能切开**：

- **读得多、交得少**：查资料、搜代码、看日志。拆出去很划算。
- **真的互不依赖**：几份资料可以同时查。反过来，后一步要用前一步读到的东西，就别拆，交接时丢的正好是那个细节。
- **不能先入为主**：评审不该看到作者的推理，适合单独开一个 Agent。

反过来，几个 Agent 同时改同一批文件，就要不停互相确认改了哪里，通常比一个人慢，还容易冲突。

拆开也更贵。Anthropic 在介绍他们的研究系统时提到，多 Agent 系统用掉的 token 约是普通对话的 15 倍；他们也说，大部分编程任务里真正能并行的部分，比研究类任务少。

先用一个 Agent 做好，遇到主上下文装不下，或者能同时做的事确实很多，再拆。

到这里，组织方式讲完了。接下来四课讲怎样让它可靠：怎样接外部能力、怎样防注入、怎样限制权限、怎样判断它变好还是变坏了。

## 参考资料

- [Hello-Agents 第十五章：构建赛博小镇](https://github.com/datawhalechina/Hello-Agents/blob/main/docs/chapter15/%E7%AC%AC%E5%8D%81%E4%BA%94%E7%AB%A0%20%E6%9E%84%E5%BB%BA%E8%B5%9B%E5%8D%9A%E5%B0%8F%E9%95%87.md)：角色、记忆、好感度和共享状态的完整实现。
- [Anthropic：How we built our multi-agent research system](https://www.anthropic.com/research/multi-agent-research-system)：监督者加子 Agent 的实践、收益和 token 用量。
- [OpenAI Agents SDK：Handoffs](https://openai.github.io/openai-agents-python/handoffs/)：移交模式的一种实现。
