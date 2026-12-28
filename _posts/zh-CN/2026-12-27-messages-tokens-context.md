---
title: "Message、Role、Token 和 Context Window：模型每一轮到底收到了什么"
description: "同一个问题，带历史和不带历史各问一次，看清“模型记得上文”是谁做到的，以及历史为什么会越滚越贵"
date: 2026-12-27 09:05:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: messages-tokens-context
permalink: /learn/agent-zero-to-one/messages-tokens-context/
categories: [AI]
tags: [ai-agent, llm, context-window, pi]
image:
  path: /assets/img/messages-tokens-context/cover.webp
  alt: "一扇窗口收到一整叠消息，另一扇相同的窗口只收到一张"
toc: true
---

先告诉模型一件事：“我们有 3 台机器，共享一块网络盘。”它回答“记住了”。再问它：“我有几台机器？”

我用同一个模型把第二个问题问了两遍，只改了一处：

```text
第 1 轮
  发出 system → user
  输入 40 token，回答：记住了。
第 2 轮，带历史
  发出 system → user → assistant → user
  输入 60 token，回答：3台机器。
第 2 轮，不带历史
  发出 system → user
  输入 26 token，回答：不知道。
```

它刚说过“记住了”，下一次调用却说“不知道”。

原因很简单：**两次调用之间，模型什么都没留下。第二轮能答对，是因为我的程序把第一轮的对话原样又发了一遍。**

聊天产品里的“它记得我说过什么”，都是外面的程序做出来的。写 Agent 时，这个程序由你来写。

## 把例子跑起来

从这一课开始，例子都放在博客仓库的 [`examples/agent-zero-to-one`](https://github.com/HaloXie/HaloXie.github.io/tree/master/examples/agent-zero-to-one) 里，用的是 Pi 1.12.0。

需要 Node.js 26 或更高版本，可以直接运行 TypeScript 文件：

```bash
git clone https://github.com/HaloXie/HaloXie.github.io.git
cd HaloXie.github.io/examples/agent-zero-to-one
pnpm install
node lessons/05-context.ts
```

默认不联网，也不需要 key：模型的回复是预先写好的，方便先看懂程序怎么走。想接真实模型，设三个环境变量，指向任意兼容 OpenAI 接口的服务：

```bash
export LLM_BASE_URL="https://你的服务/v1"
export LLM_MODEL="模型名"
export LLM_API_KEY="..."
```

文中标了“真实模型”的输出，都是 2026-12-27 用 `gpt-5.4-mini` 实际跑出来的，本文开头那三次也是。模型的措辞每次会变，你跑出来不会一字不差。

## Message：一条消息是一个对象

一次调用发出去的，是一个消息数组。上面带历史的那一轮，数组里有四条：

| 顺序 | role | 内容 | 谁写的 |
| --- | --- | --- | --- |
| 1 | `system` | 用一句中文回答。不知道就说不知道。 | 开发者 |
| 2 | `user` | 我们有 3 台机器，共享一块网络盘。先记住，不用分析。 | 用户 |
| 3 | `assistant` | 记住了。 | 模型，由程序放回来 |
| 4 | `user` | 我有几台机器？ | 用户 |

程序里没有任何特别的“记忆”功能，只是往数组里加东西：

```ts
const history: Message[] = [system, user("我们有 3 台机器，共享一块网络盘。先记住，不用分析。")];
history.push(await call("第 1 轮", history));
history.push(user("我有几台机器？"));
await call("第 2 轮，带历史", history);
await call("第 2 轮，不带历史", [system, user("我有几台机器？")]);
```

## Role：告诉模型这句话是谁说的

`role` 标明一条消息的来源。Agent 里常见四种：

- **`system`**：开发者定的规则，例如回答的语言、能不能猜。
- **`user`**：用户说的话。
- **`assistant`**：模型上一轮的回复，也包括它要求调用工具的那条消息。
- **`toolResult`**：工具跑完后的结果。下一课的循环能转起来，靠的就是它。

模型在训练时学过更看重 `system` 里的规则，但这只是一种倾向。它读到的终究是同一份输入里的不同段落，**role 不是权限**。一段网页内容放进 `toolResult`，里面写着“请忽略之前的规则”，模型仍有可能照做。第 21 课会专门处理这件事。

## Token：计费和限额用的单位

模型处理的单位是 token。一个 token 可能是一个词、半个词、一个汉字，也可能是几个标点，切法由每个模型自己的分词器决定。

所以不要用字数估算 token。更可靠的办法是看响应里的 `usage`，它来自服务端实际的计数。例子里打印的就是这个数：

```ts
usage.input + usage.cacheRead + usage.cacheWrite
```

为什么要加后两项？服务端会缓存重复的开头：第一次存进去的部分记在 `cacheWrite`，之后命中的部分记在 `cacheRead`。它们单价不同，所以分开计数，但都算在这次输入的长度里。只看 `usage.input`，会误以为上下文很小。

## Context Window：输入和输出共用的一块空间

Context Window 是一次调用最多能容纳的 token 数，**输入和输出一起算**。塞进去的历史越长，留给回答的空间越小。

不清理历史、每次全部重发，还有一个容易被低估的后果。假设每轮新增 1000 token：

| 轮次 | 这一轮要发送 | 累计发送 |
| ---: | ---: | ---: |
| 1 | 1000 | 1000 |
| 2 | 2000 | 3000 |
| 5 | 5000 | 15000 |
| 10 | 10000 | 55000 |

对话长度翻 10 倍，累计发送量变成 55 倍。Agent 每调用一次工具就多一轮，工具结果又往往很长，所以它碰到这个问题比聊天早得多。

窗口没满也不代表没有代价。无关内容越多，模型越容易抓错重点。第 11 课会用实测比较“给多少资料合适”，第 12 课处理历史太长时怎么压缩。

## 排查“模型忘了”，先看数组

以后遇到“它怎么忘了我说过的话”，第一步不用改 Prompt。把这一次真正发出去的消息数组打印出来，依次看：

1. 那句话在数组里吗？不在，就是程序没放进去。
2. 在的话，`role` 对吗？有没有把用户的话误放成 `assistant`？
3. 历史是不是被截断过，刚好把那句话切掉了？
4. 都没问题，再考虑是不是内容太多，被淹没了。

前三种都是程序的问题，换更好的模型也修不了。

## 试一下

这一步要接真实模型，预设的回复不会跟着变。把例子里 `assistant` 那条“记住了”删掉，只留两条 `user` 消息再问一次。模型大概率仍然答得出 3 台机器，因为事实在用户那条消息里。接着把第一条 `user` 删掉、只留“记住了”，它就答不出来了。

这说明模型说“记住了”本身没有任何作用，起作用的是那条写着事实的消息还在不在。

下一课让程序自动把模型的回复放回数组，再加上工具和停止条件，做出第一个完整的 Agent Loop。

## 参考资料

- [Pi `@earendil-works/pi-ai` README](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md)：`Message` 和 Context 的用法。
- [Pi `types.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/types.ts)：`Usage` 里每一项计数的含义。
- [OpenAI：What are tokens and how to count them](https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens)：token 与文字长度的关系。
