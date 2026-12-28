---
title: "Prompt Engineering 与 Context Engineering：规则写一次，资料每次挑"
description: "规则不变，只换给模型的资料，跑四次真实调用：资料没给对，再好的 Prompt 也答不出来；资料给多了，花 11 倍的 token 得到同一个答案"
date: 2026-12-27 09:35:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: prompt-vs-context-engineering
permalink: /learn/agent-zero-to-one/prompt-vs-context-engineering/
categories: [AI]
tags: [ai-agent, context-engineering, prompt-engineering]
image:
  path: /assets/img/prompt-vs-context-engineering/cover.webp
  alt: "一张固定的规则卡片，旁边从满满的书架上只取了一页资料放到桌面"
toc: true
---

模型答错了，多数人的第一反应是改 Prompt：语气再严厉一点，再加一句“请务必仔细”。

先做个实验。规则固定不变：

> 只根据 `<doc>` 里的内容回答；资料里没有就说没有。用一句中文回答，末尾写出处 id。

问题也不变：“WAL 文件长到多大时，SQLite 默认会自动做 checkpoint？”只换资料，用真实模型跑四次，结果是：

| 给模型的资料 | 输入 token | 回答 |
| --- | ---: | --- |
| 不给 | 55 | 没有提供这项信息 |
| 给错一篇 | 515 | 资料里没有提到 |
| 只给搜到的第一篇 | 312 | 达到 1000 页时，出处 wal-checkpoint |
| 六篇全给 | 3425 | 达到 1000 页时，出处 wal-checkpoint |

前两次答不出来，规则写得再漂亮也没用，因为答案根本不在输入里。后两次都答对了，但最后一次多花了 11 倍的 token，换来同一句话。

**Prompt Engineering 管规则怎么写；Context Engineering 管这一次该让模型看到什么。** 遇到错误，先分清是哪一边的问题，再动手改。

## 规则和资料，更新的节奏不同

把一次调用的输入摊开，大致有五类东西：

| 内容 | 多久变一次 | 归谁管 |
| --- | --- | --- |
| 角色、语言、不能做什么 | 几周改一次 | Prompt |
| 输出格式、例子 | 几周改一次 | Prompt |
| 工具定义 | 功能变了才改 | 两边都沾：说明是写给模型的规则，选哪些工具是 Context |
| 检索到的资料、文件内容 | 每次都不同 | Context |
| 历史消息、已完成的步骤 | 每一轮都在长 | Context |

规则改一次，影响所有请求，要像代码一样评审和测试。资料每次都不同，靠人写不过来，要写成程序：从哪里取、取多少、按什么顺序放、超了先丢什么。

所以 Context Engineering 做到后来，主要是在写选择资料的代码，和“提示词技巧”关系不大。

## 先查资料到没到，再改规则

回答不对时，按这个顺序查：

1. **正确答案在这次的输入里吗？** 把实际发出去的内容打印出来，搜关键词。没有，就去修检索或历史，改 Prompt 没用。
2. **在，但混在一大堆别的内容里？** 去掉无关的，再试一次。变好了，说明是资料太多。
3. **资料正确又不多，它仍然答错？** 这时才轮到规则：是不是没说清楚，是不是两条规则互相冲突，需不需要给个例子。
4. **规则也清楚？** 可能是任务超出了这个模型的能力，换模型试试。

第一步最常被跳过：还没看输入里有没有答案，就急着改 Prompt。反过来，资料齐了也不一定能答对。第 12 课会看到一个例子：资料里明明写着正确内容，模型却把紧挨着的另一句话也算了进来。那种情况属于第 3 步，靠补资料解决不了。

## 多给一点，更保险吗

表里最后一行答对了，看起来无非多花点钱。规模一大，代价就不止于此：

- **每一轮都要重发。** 3425 个 token 的资料，在十轮的 Agent 里会被发送十次。
- **相似内容会互相干扰。** 六篇文档里有四篇谈到网络盘，侧重点各不相同。资料越多，模型越可能把两处的话拼成一句原文里没有的结论。
- **位置有影响。** 研究发现，关键信息放在长输入的中间时，一些模型的准确率会低于放在开头或结尾。

反过来，给太少会漏。可以先这样做：**只给够回答问题的最少资料，同时给模型一个工具，不够时让它自己去取。** 第 13 课会比较这两种给法。

## 怎样放资料

选好资料，摆放也有讲究。实验里每篇文档都包了一层标签：

```ts
const render = (docs: Doc[]) => docs.map((doc) => `<doc id="${doc.id}" source="${doc.url}">\n${doc.body}\n</doc>`).join("\n");
```

这样做有三个好处：模型分得清规则和资料，回答时能引用 id，程序也能用 id 去核对引用是否存在。

顺序上，把不变的规则和工具放在最前面，每次变化的资料和问题放在后面。很多模型服务会缓存重复的开头，前面稳定不变，费用和等待时间都会下降。我在[《Prompt caching：为什么只改一个 token，后面就不能复用？》](/posts/general/prompt-cache-prefix/)里写过具体的计费影响。

## 试一下

把 `lessons/11-context-budget.ts` 里的问题换成“WAL 比回滚日志快多少？”，再跑一次。六篇全给的那一行，留意它有没有说出文档里没写的数字。

只问一次说明不了问题，同一组多跑几遍，看答案稳不稳。第 23 课会把这种对比做成正式的评估集。

资料会选了，还有一样东西会自己不断变长：对话历史。下一课处理它。

## 参考资料

- [Anthropic：Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)：怎样把上下文当成有限资源来分配。
- Liu et al., [Lost in the Middle: How Language Models Use Long Contexts](https://arxiv.org/abs/2307.03172)：关键信息的位置怎样影响准确率。
