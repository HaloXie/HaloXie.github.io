---
title: "一个好 Tool 的 Schema 应该怎么写：从 28/60 到 60/60，靠的是哪一处"
description: "同一个后端、同样六句话，一次只改工具定义的一处，用两个模型各跑几十次，看真正起作用的是哪一处"
date: 2026-12-27 09:20:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: good-agent-tool-schema
permalink: /learn/agent-zero-to-one/good-agent-tool-schema/
categories: [AI]
tags: [ai-agent, tool-calling, json-schema, tool-design]
image:
  path: /assets/img/good-agent-tool-schema/cover.webp
  alt: "左边的大洞什么形状都能掉进去，右边三个形状准确的孔只接受匹配的积木"
toc: true
---

这一课换个更常见的后端：查客服工单。它接受状态、起始日期和条数三个参数。

我给同一个后端写了两份工具定义，用同样的六句话去问，例如“我们回复过、对方还没理我们的单子，给我 10 张”。每句问 10 次，用 `gpt-5.4-mini`，记录模型给出的参数有几次能被后端认出来：

```text
tickets:      28/60
list_tickets: 60/60
```

模型没换，Prompt 没换，后端也没换。差的 32 次，全在工具定义里。

## 错在哪里

第一份定义是这样的，很多人赶时间时都写过：

```ts
const vague: Tool = {
  name: "tickets",
  description: "Query tickets.",
  parameters: obj({ status: opt(str()), date: opt(str()), n: opt(str()) }),
};
```

失败的调用长这样：

```text
哪些工单在等客户回复？              → {"status":"waiting_customer_reply"}
看 3 张已解决的工单                 → {"status":"resolved","n":"3"}
我们回复过、对方还没理我们的单子……  → {"status":"replied","n":"10"}
```

每一个都说得通。模型看得懂用户在问什么，也猜到要填状态，它只是不知道后端管这个状态叫 `waiting_customer`。

**这些错误不会报错。** 后端拿到不认识的状态，多半返回空列表，模型便告诉用户“目前没有这样的工单”。用户得到一个语气肯定的错误答案，日志里还一片正常。

## 改了什么

```ts
const clear: Tool = {
  name: "list_tickets",
  description: "List support tickets, newest first. Read-only. Does not search ticket text.",
  parameters: obj({
    status: opt(oneOf(["open", "waiting_customer", "closed"], { description: "open = our team has not finished it; waiting_customer = we replied and wait for the customer" })),
    created_from: opt(str({ description: "Inclusive start date, YYYY-MM-DD", pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    limit: opt(int({ minimum: 1, maximum: 50, description: "Default 20" })),
  }),
};
```

每一处改动都有理由：

| 改动 | 想挡住的错误 |
| --- | --- |
| 状态写成枚举，并解释每个值的含义 | 编造一个后端不认识的状态 |
| `date` 改名 `created_from`，写明包含当天 | 分不清是创建时间还是更新时间、当天算不算 |
| `n` 改成 `limit`，用整数，给上下限和默认值 | 一次要一万条 |
| 名字写成“动词 + 对象” | 看不出是查询还是修改 |
| 说明写出**不能做什么** | 拿它去搜工单正文 |

五条理由听起来都对。我原来写到这里就停了，准备让你五条都照做。但五处是一起改的，这个满分到底该归功于谁，我其实不知道。

## 一次只改一处

于是从那份含糊的定义出发，每次只改一处，别的不动。换了一个更强的模型再做一遍：

| 只改这一处 | gpt-5.4-mini | gpt-5.5 |
| --- | ---: | ---: |
| 什么都不改 | 28/60 | 12/30 |
| 名字和说明 | 28/60 | 14/30 |
| 日期字段 | 29/60 | 13/30 |
| 条数字段 | 28/60 | 12/30 |
| **状态列成枚举** | **54/60** | **30/30** |
| 枚举，并解释每个值 | 53/60 | 29/30 |
| 五处全改 | 60/60 | 26/30 |

> `gpt-5.5` 是请求时写的名字。12 月 28 日复查，本地网关收到这个名字后，实际由 `gpt-5.6-terra` 回答。27 日运行时没有记下响应里的型号，所以本文写 `gpt-5.5` 的数字，请读成“比小模型强一档的模型”。

**几乎全部的提升都来自枚举这一处。** 其他几处单独改，和没改分不出差别。连“解释每个值的含义”也没有多得分，因为 `waiting_customer` 这个名字已经说明了自己。

还有两件和我预想相反的事：

- **更强的模型没有猜得更准。** 我原来在文末写过“换更强的模型，第一份定义的分数可能会高一些”。实际是 12/30，还不到一半。后端把状态叫什么，是你们团队内部的约定，再聪明也推不出来。
- **五处全改反而丢了 4 分。** `gpt-5.5` 看到 `created_from` 的说明里写着“包含当天”，就把“12 月 1 日以后”理解成从 12 月 2 日开始。这个理解说得通，是我的题目有歧义，标准答案只认 12 月 1 日。

那另外四处还要不要改？要，但理由得换。它们防的错，这六道题里没有出现：没有一道题会让模型去搜正文，也没有一道题会让它一次要一万条。**没测出作用，不等于没有作用，只是你现在没有证据。** 时间不够时先改枚举；说明里“不能做什么”那句，等工具多到会选错时，用选错的真实例子来测。

## 可选参数被悄悄变成了必填

第一次用 `gpt-5.5` 跑，成绩差得离谱：不管定义怎么写，都只有 1/30 到 5/30。失败的调用长这样：

```text
哪些工单在等客户回复？ → {"status":"waiting_customer","date":"2026-12-27","n":"100"}
看 3 张已解决的工单     → {"status":"closed","created_from":"1900-01-01","limit":3}
```

状态全对，错在多填：没人提日期，它填了今天，或者 1900 年。每个可选参数都被填满了。

原因在一个没写出来的开关。OpenAI 的 Responses 接口有严格模式，**请求里不写 `strict`，它会尽量按严格模式处理**；而严格模式要求所有字段必填。从表现看，我用的网关把请求转成了这种接口，定义里的“可选”就失效了，模型只好编一个值。旧的 Chat Completions 接口默认不严格，所以同一份代码换个模型就变了样。

写明 `strict: false` 之后，同一个问题连问 3 次，都只返回 `{"status":"waiting_customer"}`，上面表里的 `gpt-5.5` 成绩也是这样跑出来的。

如果你确实想用严格模式，可选字段要写成“可以是 null”，让模型有办法表示“用户没说”。检查方法很简单：问一句不涉及可选参数的话，看它有没有凭空多填。

## Schema 有两个用途

`pattern`、`minimum` 这些约束会发给模型，让它知道该怎么填；程序执行之前，还要拿同一份 Schema 校验一遍。Pi 的 `validateToolArguments` 做的就是第二件事。校验之前，它会先顺手纠正类型，例如把 `"5"` 变成 `5`。所以执行工具时要用它返回的参数，不要用模型给的原始参数。

不能只靠发给模型的那一份。模型大多数时候会遵守，但“大多数时候”不能当保证，部分模型服务也会忽略一些 JSON Schema 关键字。

校验通过，也只说明格式正确。`limit: 50` 合法，不代表这个用户有权看这 50 张工单。**权限要在工具内部，按当前登录的用户去查，不要做成一个让模型填的参数。** 如果参数里有 `user_id`，模型就有机会填成别人的。

## 返回值也是说明书

模型下一步怎么走，取决于工具返回了什么。几个好用的做法：

- **返回能直接用于下一步的 id。** `search_docs` 返回 `wal-overview: WAL: Overview`，模型就能拿 id 去读原文。
- **空结果写清楚。** `No match for "xyz".` 比一个空数组好，后者可能被理解成工具坏了。
- **截断时说出来。** 只返回前 20 条，就写上“共 134 条，显示前 20 条”。不然模型会按 20 条做统计。
- **去掉没用的字段。** 每个字段都要占上下文，而且每一轮都会重新发送。

## 自己测一遍

工具定义写得好不好，光看没有用，跑一下才知道。本课的脚本 `lessons/08-schema-eval.ts` 就是一个小模板，可以换成你的工具：

```ts
{ ask: "我们回复过、对方还没理我们的单子，给我 10 张", status: "waiting_customer", limit: 10 },
```

1. 找六到十句用户真实说过的话，尽量选说法含糊、和字段名对不上的。
2. 每句写下后端应该收到的参数。
3. 每句跑 5 次以上，看失败的参数长什么样。
4. 改定义，不改这组句子，再跑一次。**一次只改一处**，不然你只知道变好了，不知道为什么。

第 3 步比通过率更有用：`waiting_customer_reply` 直接告诉你，缺的是一份枚举。

这组数字来自两个模型、六句话，2026-12-27 运行。六句话都绕着“状态”转，所以枚举的作用特别显眼；换成日期说法很多的业务，起作用的可能就是日期字段。能带走的是测法，不是排名。

参数填对了，工具仍然会失败：网络断开、服务超时、对象不存在。下一课让模型分得清这些失败，也让程序不至于把一次扣款执行两遍。

## 参考资料

- [Anthropic：Writing effective tools for agents](https://www.anthropic.com/research/writing-tools-for-agents)：工具命名、返回内容和用评估改进工具的经验。
- [OpenAI：Function calling, Strict mode](https://developers.openai.com/api/docs/guides/function-calling?api-mode=responses)：两种接口在不写 `strict` 时的默认行为，2026-12-27 查证。
- [JSON Schema：Validation](https://json-schema.org/draft/2020-12/json-schema-validation)：`enum`、`pattern`、`minimum` 等关键字的定义。
