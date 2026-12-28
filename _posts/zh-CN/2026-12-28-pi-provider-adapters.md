---
title: "工具明明失败了，换一家接口，“失败”两个字就没了"
description: "同一段对话发给 OpenAI 和 Anthropic，消息条数、参数格式、失败标记都不一样。中间格式怎么选，换模型续聊会丢什么"
date: 2026-12-28 08:20:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-provider-adapters
permalink: /learn/build-pi-agent/pi-provider-adapters/
categories: [AI]
tags: [ai-agent, pi, model-api]
image:
  path: /assets/img/pi-provider-adapters/cover.webp
  alt: "行李转盘旁，工作人员把同一批行李装进两种形状不同的箱子，一枚红色标签掉在了地上"
toc: true
---

模型同时读两个文件，一个读到了“苹果”，另一个不存在。`mini-pi` 的历史里，第二条结果清楚地标着 `isError: true`。

同一条结果，发给两家接口以后变成这样：

```text
Anthropic：{"type":"tool_result","tool_use_id":"call_2","content":"找不到 b.txt","is_error":true}
OpenAI   ：{"role":"tool","tool_call_id":"call_2","content":"找不到 b.txt"}
```

OpenAI 的 Chat Completions 接口里，工具消息没有“失败”这个字段。标记到这里就丢了，模型只能从文字里猜。这次的文字恰好写着“找不到”，猜得出来；要是工具只回了一个空字符串，就没人知道它失败了。

## 同一段对话，两家差在哪

我起了一个只收不答的本地服务，让 `mini-pi` 带着同一句系统提示词和同样的四条消息，用两种接口各发一次，把请求原文记下来。发给 OpenAI 的有 5 条，系统提示词占了第一条：

```text
{"role":"system","content":"你是编程助手。"}
{"role":"user","content":"比较 a.txt 和 b.txt"}
{"role":"assistant","content":"两个一起读。","tool_calls":[{"id":"call_1","type":"function","function":{"name":"read","arguments":"{\"path\":\"a.txt\"}"}},…]}
{"role":"tool","tool_call_id":"call_1","content":"苹果"}
{"role":"tool","tool_call_id":"call_2","content":"找不到 b.txt"}
```

发给 Anthropic 的只有 3 条，系统提示词单独放在外面，两个工具结果合成了一条：

```text
system 字段："你是编程助手。"
{"role":"user","content":"比较 a.txt 和 b.txt"}
{"role":"assistant","content":[{"type":"text","text":"两个一起读。"},{"type":"tool_use","id":"call_1","name":"read","input":{"path":"a.txt"}},…]}
{"role":"user","content":[{"type":"tool_result","tool_use_id":"call_1","content":"苹果","is_error":false},{"type":"tool_result","tool_use_id":"call_2",…}]}
```

（省略号处是第二个调用和它的结果，写法和前一个一样，脚本会打印全文。）

| | OpenAI Chat Completions | Anthropic Messages |
| --- | --- | --- |
| 系统提示词 | 第一条消息 | 单独的字段 |
| 工具参数 | 一段 JSON **字符串** | 一个对象 |
| 工具结果 | 单独的 `tool` 角色，一个结果一条 | 装在 `user` 消息里，同一批合成一条 |
| 失败标记 | 没有 | `is_error` |
| 因为要用工具而停下 | `tool_calls` | `tool_use` |
| 写到上限 | `length` | `max_tokens` |

最容易写错的是“合成一条”。把两个结果拆成两条 `user` 消息，看起来也说得通，但 [Anthropic 的文档](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use)特意提醒，这样会“教会”Claude 以后少用并行调用。请求不报错，只是模型慢慢变得一次只读一个文件，这种问题很难查到。

## 中间格式：只存事实，不存某一家的写法

循环、存档、界面都要读历史。要是直接存 OpenAI 的格式，每个读历史的地方都得先把参数从字符串解析出来，换到 Anthropic 时还得再翻译一遍。

所以 `mini-pi` 有一份自己的格式，在[第 01 课](/learn/build-pi-agent/pi-faux-model-first/)就定好了。选字段时我只问一个问题：两家不一样的时候，哪一种保留的信息更多？

- 参数存成对象。变成字符串随时可以，反过来要先解析，还可能失败。
- 每个工具结果单独一条，带着 `isError`。要不要合并、标记放不放得下，等发送时再管。
- 停止原因归成五种：说完了、要用工具、写到上限、出错、被取消。

**对方装不下的信息，到发送的最后一步才丢。** 历史里留着完整的那份，将来换一家能表达它的接口，标记还在。

于是每个适配器只剩两件事：把历史翻译成对方要的请求，把对方发来的流翻译成统一的碎片。以 Anthropic 的结果合并为例：

```ts
if (message.role === "toolResult") {
  // 同一批结果必须放在同一条 user 消息里
  if (!results) output.push({ role: "user", content: (results = []) });
  results.push({ type: "tool_result", tool_use_id: safeId(message.toolCallId), content: message.content, is_error: message.isError });
  continue;
}
results = undefined;
```

拼碎片、解析参数、处理断线这些事，两家共用[上一课](/learn/build-pi-agent/pi-streaming-partial-json/)的代码。

写完以后，我让真的 Pi 1.12.0 用同一段对话向同一个本地服务发请求，逐条比较消息：OpenAI 的 5 条全部相同，Anthropic 的 3 条也全部相同。Pi 把工具结果[合并](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/anthropic-messages.ts#L1704-L1728)的写法也和这里一样，不过它还要处理图片等情况，代码长得多。

## 停止原因不能全信

表里的停止原因看上去一一对应，我一开始就用它判断要不要执行工具：`tool_calls` 就执行，`stop` 就结束。

接上本地网关后，有一个上游在回复里带着工具调用，停止原因却写着 `stop`。照原来的判断，这次调用会被悄悄扔掉，任务停在半路。

所以循环看的是内容：回复里有工具调用，就执行。停止原因只用来认出三种不能照常往下走的情况：写到上限、出错、取消。Pi 的循环也是[数内容里的工具调用](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L272-L287)。

还有一种情况是遇到没见过的停止原因。两家都可能增加新的值，猜成“正常结束”最省事，也最危险。`mini-pi` 把不认识的一律当成出错，并把原文写进错误里，至少看得见。

## 换个模型接着聊，会丢什么

有了中间格式，中途换模型时历史不用重写。我让三个模型接力，共用一份历史，各跑一次。它们都经过本地网关，用的是 OpenAI 格式，所以这里只看历史接不接得上，没有换适配器：

```text
gpt-5.4-mini：调用 2 次，id 形如 call_Sl6…（长 29），参数分 8 段到；水果一共 8 个。
claude-haiku-5-5：调用 1 次，id 形如 toolu_01…（长 30），参数分 3 段到；三个文件加起来一共 15 个水果（苹果 3 + 香蕉 5 + 橘子 7）。
gemini-4-hydrogen：调用 0 次；最多的是橘子，共有 7 个。
```

第二个模型只读了 `c.txt`，前两个文件的内容是从历史里拿的；第三个没有读任何文件，也答对了。

对话能接上，但有两样东西带不过去。

**第一样是思考过程。** 有些模型会返回思考内容，还附一个签名，下次要原样带回。签名只有原来的模型认。`mini-pi` 不保存思考内容；Pi 会保存，换模型时整块丢掉。[源码注释](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/transform-messages.ts#L127-L138)还解释了为什么不把它改成普通文字留下：新模型会以为那是上一条回复里说出口的话。

所以换模型以后，新模型看得到做过什么，看不到当时为什么这么做。重要的理由，最好让模型写在回复里。

**第二样是调用的编号。** 每个工具结果靠 id 找到对应的调用，而各家允许的 id 不一样。Pi 发给 Anthropic 前，会把不允许的字符换成下划线，再[截到 64 个字符](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/anthropic-messages.ts#L1533-L1536)。

我给 Pi 造了一段历史，里面有一块思考内容，还有两个长 id，前 64 个字符完全相同。看它换模型前后发出去什么：

```text
还是原来的模型：回复里的块 thinking、tool_use、tool_use；两个调用的 id 不同（长 77）
换成另一个模型：回复里的块 tool_use、tool_use；两个调用的 id 变成了同一个（长 64）
```

思考没了，两个 id 也撞在一起，分不清哪个结果是谁的。这是我故意造出来的，没有在真实对话里碰到过。不过防住它只要一行：`mini-pi` 在 id 太长或有特殊字符时，只留前 40 个字符，后面接上一小段哈希。

## 发送前，先把历史收拾干净

历史里会留下半截的记录，界面要显示它们，但不能原样发给模型。`mini-pi` 每次发送前都整理一遍，只动发出去的那份：

- 出错或被取消的回复去掉，它可能只说了一半；
- 如果一条结果对应的调用已经去掉，它也跟着去掉；
- 有调用却没有结果，补一条“没有记录到结果”。

第三条不补会怎样，第 09 课会用真模型试。Pi 在[同样的位置](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/transform-messages.ts#L179-L224)去掉失败的回复、补上缺的结果，补的文字是 `No result provided`。

说回开头丢掉的那个标记。既然有的接口装不下它，错误文字就得自己说清楚“失败了”。这不是小题大做，第 07 课会看到，同一个错误少写几个字，模型就从 10 次全改对变成一次都改不对。

讲到那里之前，还有一个更急的问题：停止原因是 `length` 时，回复里的工具调用还能不能执行？

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/05-providers.ts     # 离线：两种请求原文、和 Pi 对比、换模型
node --test "src/model/*.test.ts"

# 接真模型再看接力，任意 OpenAI 兼容端点都行
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二,模型三 node lessons/05-providers.ts
```

网关可能把请求转给别的模型，所以第 05 到 09 课的真模型实验，最后都会打印响应里的 `model` 字段，看清是谁答的。

Anthropic 的适配器只在本地服务上测过，并和 Pi 发出的消息比过，没有连官方接口跑。

## 参考资料

- Pi 1.12.0，[`transform-messages.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/transform-messages.ts)：换模型和发送前的整理。
- Pi 1.12.0，[`openai-completions.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/openai-completions.ts#L1506-L1530) 与 [`anthropic-messages.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/anthropic-messages.ts#L1881-L1912)：两家停止原因的对照。
- Anthropic，[Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use) 与 [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)：工具结果的摆放要求。
