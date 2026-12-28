---
title: "Tool Calling 不是 Agent：差的是看完结果再决定"
description: "同一个问题、同一组工具，只调用一次和放进循环各跑一遍，看清 Tool Calling 到哪里为止、Agent 从哪里开始"
date: 2026-12-27 09:15:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: tool-calling-is-not-agent
permalink: /learn/agent-zero-to-one/tool-calling-is-not-agent/
categories: [AI]
tags: [ai-agent, tool-calling, agent-loop]
image:
  path: /assets/img/tool-calling-is-not-agent/cover.webp
  alt: "左边的盒子放下后没有人打开，右边的盒子被打开检查，并引出下一个工具"
toc: true
---

“我给模型接了工具，所以这是一个 Agent。”这句话很常见，但接上工具之后，系统能做的事可能一点都没变多。

还是上一课的问题：三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？这次要求给出文档原句。工具不变，第一次只允许模型调用一次工具，第二次允许它看完结果再决定下一步。下面是真实模型的输出。

```text
只调用一次工具，程序手里只有：
wal-concurrency: WAL: Concurrency
wal-overview: WAL: Overview
client-server: When a client/server RDBMS may work better
```

```text
放进循环，3 轮后：
不能。SQLite 文档明确说：
“All processes using a database must be on the same host computer;
WAL does not work over a network filesystem.”
```

第一次，模型选对了工具，参数也对，但程序手里只有三个标题，回答不了问题。第二次，它看到标题，决定读原文，读完找到原句，再回答。

**Tool Calling 是模型填写一次调用请求；Agent 是程序把结果送回去，让模型据此决定下一步。**

## 模型只负责填单子

把 Tool Calling 想成点菜。你给模型一份菜单，写着每个工具的名字、用途和参数格式；它返回一张填好的单子：

```json
{ "name": "search_docs", "arguments": { "query": "WAL network filesystem" } }
```

到这里，模型的工作就结束了。菜还没做：程序既没去搜文档，也没发网络请求。接下来谁执行、执不执行、结果给谁看，全由你的程序决定。

所以一次 Tool Calling 至少有三种用法，后两种都不是 Agent：

| 用法 | 结果给谁 | 例子 |
| --- | --- | --- |
| 循环 | 放回对话，模型决定下一步 | 研究助手、写代码的 Agent |
| 一次分发 | 程序直接执行，回给用户 | “把灯关了”，调用一次就结束 |
| 结构化输出 | 程序当数据用，什么都不执行 | 从合同里抽取日期和金额 |

第三种很实用：定义一个名叫 `submit` 的工具，参数就是你想要的字段，再要求模型必须调用它，就能拿到格式稳定的 JSON。后面第 16、17 课的规划和评审都用这个办法。

## 不用循环，有时更好

看完对比，很容易觉得循环总是更强。其实它更贵，也更难预测：上面那次循环调用了 3 次模型，每次发送的内容都比上一次多。

判断时问一个问题：**拿到工具结果之后，下一步会不会因为结果不同而不同？**

- 用户说“查一下订单 1024 的状态”。查到什么就展示什么，一次调用就够。
- 用户说“订单 1024 为什么还没到”。可能要查物流，发现卡在海关后再查清关规则，也可能一查就是地址写错。下一步取决于结果，需要循环。

介于两者之间还有一种：步骤固定，只是中间用到工具，例如“每天早上查三个指标，写成一段话”。这是 Workflow，写成普通代码最合适，第 01 课讲过区别。

## 在画布上拖出来的，算 Agent 吗

Dify、n8n、Coze 这类低代码平台，把模型、搜索、判断都做成方块，拖到画布上连起来就能跑。它们常把成品叫“智能体”，但顺着画布上的连线问一句“谁决定下一步”，就知道里面是什么：

- **方块之间的线是你画的**：先搜新闻，再总结，再发到群里。下一步早就定好了，这是 Workflow，只是用图代替了代码。就算有个方块让模型判断走哪条线，只要每条线都是你事先画好的，也还是 Workflow。
- **某个方块里挂了几个工具，由模型自己选、看完结果再选**：这个方块内部才是 Agent 循环。

实际项目常常两样都有：外面是固定流程，中间一两个方块里跑循环。最后五课的研究 Agent 也是这种结构，只不过用代码写。

画布适合先验证想法，也方便不写代码的同事一起改，每个方块的输入输出点开就能看。等到改动需要逐行评审、要跑自动测试，或者分支多到一屏看不全，就该换成代码了。换的是写法，“谁决定下一步”的答案不用变。

## 一条“记录”不等于一次“动作”

分清 Tool Calling 和执行，还会影响你怎么写日志。只记录“模型请求了 `send_email`”，事后你分不清邮件到底发没发：可能参数校验没过，可能被权限拦下，也可能执行时超时。

至少要分开记录这三件事：

1. 模型请求了什么；
2. 程序放行了没有，为什么；
3. 执行结果是什么，包括失败。

第 21 课的注入实验里，会看到“模型请求写入 10 次，真正执行 0 次”。只有把两者分开记，才看得出防护起了作用。

## 试一下

接上真实模型，在 `lessons/07-one-shot.ts` 里把第一段的 `maxTurns: 1` 改成 `2`。先猜一下输出会变成什么，再运行。

程序多半会拿到一整篇文档正文，但仍然没有回答：第二轮执行完 `read_doc` 就到了上限，没有第三轮来消化结果。想让模型看到结果再说话，总轮数至少要比调用工具的轮数多一轮。

模型能填对单子，前提是菜单写得清楚。下一课用 60 次真实调用，比较同一个后端配两种工具定义的差别。

## 参考资料

- [Hello-Agents 第五章：基于低代码平台的智能体搭建](https://github.com/datawhalechina/Hello-Agents/blob/main/docs/chapter5/%E7%AC%AC%E4%BA%94%E7%AB%A0%20%E5%9F%BA%E4%BA%8E%E4%BD%8E%E4%BB%A3%E7%A0%81%E5%B9%B3%E5%8F%B0%E7%9A%84%E6%99%BA%E8%83%BD%E4%BD%93%E6%90%AD%E5%BB%BA.md)：Coze、Dify、FastGPT、n8n 的完整案例。
- [Anthropic：Tool use with Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)：模型返回调用请求、由客户端执行的流程。
- [OpenAI：Function calling](https://developers.openai.com/api/docs/guides/function-calling)：同一机制在另一家接口里的写法。
