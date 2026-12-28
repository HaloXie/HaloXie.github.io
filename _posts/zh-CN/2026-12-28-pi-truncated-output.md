---
title: "JSON 合法，校验也通过，文件却只写了半个函数"
description: "回复写到长度上限被截断时，最后一个工具调用可能看起来完好无损。为什么整批都不能执行，拒绝之后又该对模型说什么"
date: 2026-12-28 08:25:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-truncated-output
permalink: /learn/build-pi-agent/pi-truncated-output/
categories: [AI]
tags: [ai-agent, pi, truncation]
image:
  path: /assets/img/pi-truncated-output/cover.webp
  alt: "装订工给一本只印到一半的书包上了精美的封面，剩下的半沓纸还散落在印刷机旁"
toc: true
---

我让 `gpt-5.4-mini` 写三个文件，同时把输出上限调得很小，让它一定写不完。最后一个工具调用的参数，结尾是这样的：

```text
…ping server');\\n  await new Promise((resolve) => setTimeout(resolve"}
```

代码停在 `setTimeout(resolve`，后面的括号、毫秒数和整个函数的结尾都没有。可是最后两个字符 `"}` 好好地在那里：字符串关上了，对象也关上了。这是一份合法的 JSON。

[第 04 课](/learn/build-pi-agent/pi-streaming-partial-json/)立过规矩，执行前用严格的 `JSON.parse`，猜出来的参数不执行。可这份参数是合法的 JSON，这条规矩拦不住它。

## 24 次截断里，19 次看着像好的

每次都要求写三个文件，每个文件的最后一行必须是 `// END`，这样一眼就能认出内容有没有写完。三个模型各用一个会触发截断的上限，经本地网关跑：

| 最后一个调用 | gpt-5.4-mini（24 次） | Gemini 4 Hydrogen（24 次） | Claude Haiku 5.5（16 次） |
| --- | ---: | ---: | ---: |
| JSON 就是坏的 | 1 | 13 | 0 |
| **JSON 完好，内容缺了结尾** | **19** | 0 | 0 |
| 完整 | 4 | 3 | 16 |
| 还没开始写调用 | 0 | 8 | 0 |

每一次都确实被截断了，停止原因都是 `length`。但截断以后长什么样，三家完全不同。

`gpt-5.4-mini` 那 19 个里，有 17 个能通过 Pi 的参数校验。如果只看单个调用，程序会高高兴兴地把半个文件写下去，再告诉模型“已写入”。

那个 `"}` 不是我的程序补的：流里最后一段就带着它。我直接看原始数据，同一条线路有时补，有时不补；改成不用流式，4 次全是坏 JSON。是网关补的，还是更上游补的，我没有查清。对程序来说结论一样：**“JSON 能解析”只说明半路上有一处把结尾补齐了，说明不了内容写完了。**

Haiku 的 16 次看起来都完整。我的推断是，被截断的那个调用根本没有发过来：Anthropic 的[文档](https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming)说，默认情况下，每个参数的值会在服务端先攒齐、检查过再发，想边写边发要另外打开。

## 为什么连完整的也不执行

最后一个调用不可信，这好理解。但它前面那些已经写完了：三家加起来 51 个，每一个都完整。为什么不先执行它们？

Pi 的选择是[整批拒绝](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L481-L513)，一个都不执行。`mini-pi` 照做：

```ts
// 写到上限被截断时，参数可能不完整，一个都不执行
const batch = reply.stopReason === "length"
  ? rejectTruncated(calls)
  : await executeTools(calls, config.tools, emit, signal);
```

要是只拒绝最后一个，会先撞上一个问题：哪个才是“最后一个”？Haiku 的例子里，最后一个看得见的调用是好的，坏的那个没有出现。`gpt-5.4-mini` 有 4 次也是正好写完一个调用才停。另外 19 次，最后一个看着好，其实只有半截。只看收到的东西，程序分不清是哪一种。

就算分得清，一批调用也常常是一件事的几个步骤。改了接口的定义，却没改用到它的地方，代码就停在改了一半的样子。

整批拒绝的代价是，写好的那几个要重写一遍，多花些 token。这笔账是确定的、有限的；写坏一个文件的代价说不准。

有意思的是，Pi 这个函数上面的注释说，参数收尾时用的是“尽力修补”的解析器。可 1.12.0 里，[OpenAI 接口的收尾](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/openai-completions.ts#L361-L376)已经换成了严格解析。注释过时了，整批拒绝却仍然必要，上面那 19 次就是理由。

## 拒绝以后，只说“请重发”不管用

拒绝要告诉模型原因，否则它会以为工具坏了。Pi 的说法是：没有执行，回复碰到了输出上限，参数可能被截断，请带着完整的参数重新调用。

听起来很周全。我拿它的中文版去试：上限 250 个 token，让 `gpt-5.4-mini` 写一个约 50 行的文件，另外给它一个追加内容的 `append` 工具，最多跑 10 轮，一共试 12 次。

结果**一次都没写完**。模型乖乖地重新发起了完整的调用，长度一样，于是又被截断，一直转到轮数用完。

更怪的是，12 次里有 8 次，它发出了一个空参数的调用：`write({})`。翻历史才明白。截断的参数解析不了，历史里就留了个空对象 `{}`。模型往回看，看到自己上次就是这么调用的，于是照着做。

所以我又换了两样东西：对模型说什么，以及历史里留什么。四种组合各跑 12 次：

| 历史里留的参数 | 对模型说的话 | 写完 | 没写完却说“好了” | 发过空参数调用 |
| --- | --- | ---: | ---: | ---: |
| 空对象 | 请重发完整的调用 | 0/12 | 0 | 8 |
| 空对象 | 先写 10 行，再每次追加 10 行 | 3/12 | 4 | 5 |
| 写到一半的参数 | 请重发完整的调用 | 3/12 | 5 | 0 |
| **写到一半的参数** | **先写 10 行，再每次追加 10 行** | **7/12** | 5 | 0 |

两样一起换，写完的从 0 次变成 7 次。只换一样都是 3 次，每组只有 12 次，看不出哪一样更管用。

这也是第 04 课那个例外的来历：停止原因是 `length` 时，历史里保留半截参数。循环已经拒绝了整批调用，这些参数不会被执行；留着只是让模型看见，自己刚才写到了哪里。

`mini-pi` 的循环仍然只说“请重新发起完整的调用”，因为它不知道有没有 `append` 可用。拆小的办法取决于你给了哪些工具，适合写在 `write` 的工具说明里。

表里还有一列更让人不安：做得最好的那种，也有 5 次没写完就说“好了”。不能凭模型一句“好了”就当写完了，要另外去查文件。

另外，`mini-pi` 的循环没有轮数上限，会一直陪模型重试，直到用户按下取消。循环每轮结束时会问一次 `shouldStop`，它返回 `true` 就停；实验里的 10 轮就是这样加的，真正使用时也该有一个。

## 连接断了，能不能直接重来

截断是“说到一半被掐断”的一种，另一种是网络断线。这时停止原因是 `error`，第一反应是自动重试。

模型正在说“现在是 1.4.0。”，说到“现在是 1.”就断了。三种处理：

```text
失败就重来：
  屏幕上：现在是 1.现在是 1.4.0。   存下来：现在是 1.4.0。 [stop]
没吐过字才重来：
  屏幕上：现在是 1.   存下来：现在是 1. [error]
外层另起一条回复：
  屏幕上：现在是 1. [失败] ｜ 现在是 1.4.0。   存下来：现在是 1.4.0。 [stop]
```

第一种最顺手，屏幕上却留下一句“现在是 1.现在是 1.4.0。”。已经显示出去的字收不回来，界面也不知道中间换过一次。第三种屏幕上有两条：断掉的那条标着失败，后面是重新回答的一条。

**还没吐出内容，可以悄悄重试；吐过内容，就得承认这条回复失败，另起一条。**

所以重试分成两层。`mini-pi` 的 `withRetry` 只管第一层，一旦有内容出去就不再插手。第二层在循环外面：失败的回复留在历史里给人看，再从这份历史接着跑一次。发给模型之前，适配器会先去掉失败的那条，模型只看到干净的对话。这一层我只写在本课的脚本里，`mini-pi` 的命令行没有自动做：说到一半断了就停下，由用户决定要不要接着说。

Pi 也分两层。回复吐过内容再断掉，它的外层[同样会整条重来](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/agent-session.ts#L4041-L4085)。这样做安全，靠的是一个前提：工具要等整条消息收完才执行。流断在半路，就说明一个工具都还没跑，重来不会把事情做两遍。

什么错误值得重试，判断也要小心。429 是接口说“请求太多”时返回的编号，同样是它：

```text
重试   HTTP 429: rate limit reached, try again in 2s
不重试 HTTP 429: {"error":{"code":"insufficient_quota"}}
```

一个是太快了，等两秒就好；另一个是额度用完，等多久都没用。上一个系列的[工具报错与重试](/learn/agent-zero-to-one/tool-errors-retries-timeouts/)讲过这类分法。我挑了 9 条报错，`mini-pi` 和 Pi 的判断全部一致，不过 Pi 认得的[报错写法](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/retry.ts#L44-L184)多得多，都是各家接口攒出来的。

过了截断和断线这两关，能走到执行这一步的，都是写完整的调用了。写完整不等于写对：字段名可能错，值可能不存在。下一课看怎么拦，以及拦下来以后哪句话能让模型一次改对。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/06-retry.ts     # 离线：三种重试、哪些错误值得重试

# 截断实验要接真模型，写成 模型=输出上限
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型=350 node lessons/06-truncated.ts cut 24
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型=250 node lessons/06-truncated.ts loop 12
```

三个模型我用的上限分别是 350、1300 和 900。换一条线路，坏 JSON 和“看着完好”的比例很可能不同，尤其是半路上会不会补上那个 `"}`。

## 参考资料

- Pi 1.12.0，[`agent-loop.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L481-L513)：截断后整批拒绝。
- Pi 1.12.0，[`retry.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/retry.ts)：哪些错误值得重试。
- Anthropic，[Stop reasons and fallback](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons)：截断时工具调用可能不完整。
- Anthropic，[Fine-grained tool streaming](https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming)：不在服务端攒齐时，可能收到残缺的 JSON。
