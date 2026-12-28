---
title: "用户插了一句话，四个文件只写了一个，模型却说“已完成”"
description: "模型正在跑工具，用户又说了一句。这句话往哪放、剩下的工具还跑不跑，决定了 Pi 的循环为什么有两层"
date: 2026-12-28 08:05:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-two-level-loop
permalink: /learn/build-pi-agent/pi-two-level-loop/
categories: [AI]
tags: [ai-agent, pi, agent-loop]
image:
  path: /assets/img/pi-two-level-loop/cover.webp
  alt: "旋转寿司店里，厨师先把手上一盘四个寿司捏完，再接过客人从传送带另一头递来的新纸条"
toc: true
---

让模型一次写四个文件，`hello.zh.txt`、`hello.en.txt`、`hello.ja.txt`、`hello.fr.txt`。第一个刚写完，用户插了一句：

> 对了，这个项目叫 Lumen，做完后告诉我一声。

程序觉得用户的新消息更要紧，剩下三个没跑，各记了一条“已跳过”，就把这句话送给模型。模型回答：

> Lumen 已经完成。

目录里只有一个文件。

这是 `gpt-5.4-mini` 的真实回答。我跑了 20 次，四个文件都写齐的只有 4 次。它看得到那三条“已跳过”，多数时候却没有补写。

插话看着是件小事，它牵出三个问题：这句话放在历史的什么位置，正在跑的工具怎么办，用户想等它干完再说又怎么办。答完这三个，循环就有了两层。

## 第一个问题：放在哪里

最直接的写法，是收到就塞进历史：

```ts
onUserInput((text) => messages.push({ role: "user", content: text }));
```

换个更常见的场面：你让它把测试修好，测试还在跑，你补了一句“只看登录模块”。历史就成了这样：模型说“我要跑测试”，用户说“只看登录模块”，然后才是测试结果。

我把这种顺序直接发给三家的模型，每种各一次，都经过本地网关（我自己跑的一个转发服务，你直接连厂商的接口也行）、用同一种 OpenAI 兼容格式：

| 用户的话在哪 | gpt-5.4-mini | Claude Haiku 5.5 | Gemini 4 Hydrogen |
| --- | --- | --- | --- |
| 工具结果之后 | 正常 | 正常 | 正常 |
| 夹在调用和结果之间 | **HTTP 400** | 正常回答 | 正常回答 |
| 结果还没回来就发 | **HTTP 400** | 又要了一次工具 | 又要了一次工具 |

OpenAI 的报错说得很清楚：模型要工具的那条消息后面，必须紧跟着每个调用的结果。

另外两家没有报错，这更难办。网关在转换格式时可能调整过顺序，我没有直连它们的接口核对。只在一家模型上试过、觉得没事，换一家就会突然全部失败。

所以规矩定死：**工具调用和它的结果之间，不插任何东西。** 用户的话先放进队列，由循环在安全的位置取。

## 第二个问题：剩下的工具还跑不跑

什么时候送过去，有两种做法。模型一次要了四个工具，第一个做完时用户说话了：

- **跳过**：剩下三个不跑，各写一条“因为用户发来了新消息，已跳过”，马上把话送过去。
- **做完**：四个都跑完，再送。

跳过听起来更体贴，用户说话就该先听。Pi 最早就是这样做的：[0.32.0 的说明](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md#L786-L788)写着，插话会在当前工具跑完后送达，并跳过剩下的工具。两个多月后的 [0.58.4](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md#L552-L556) 把它改成了等整批跑完，归在“修复”一栏里，没有写原因。

原因我自己测。就用开头那个任务，每种做法各跑 10 次：

| 模型 | 跳过：四个文件都在 | 做完：四个文件都在 | 请求次数中位数（跳过 / 做完） |
| --- | ---: | ---: | ---: |
| gpt-5.4-mini | **1/10** | 10/10 | 2 / 2 |
| gpt-5.6-terra | 10/10 | 10/10 | 3 / 2 |
| Claude Haiku 5.5 | 10/10 | 10/10 | 3 / 2 |

强一些的模型会把跳过的三个重新要一遍，结果没错，但多花一次请求。小模型大多就此放下了。我对 `gpt-5.4-mini` 又补跑了 10 次，这次 3 次写齐；没写齐的 7 次里，4 次直接说“已完成”，3 次承认只写了一个，问要不要继续。

选“跳过”，等于程序替模型作了一个决定，还得指望模型发现并补救。**已经要了的工具就做完，插话排在整批结果后面。** 模型看到的是一件做完的事，加一句新的话，不用自己去补救。

代价是慢：如果剩下的是一个要跑五分钟的测试，这句话就得等五分钟。真等不了的时候，用户要的是取消，不是插话，第 09 课会写怎么取消。

## 第三个问题：想等它干完再说

“只看登录模块”要马上送，它会改变接下来怎么做。“弄完以后顺便更新一下日志”就不该马上送：模型可能放下手里的修复，先去改日志。

所以要有两条队列。同一个任务、同一句话，分别放进两条里：

```text
插话：「把测试修好」 → 要工具 → 结果 → 「只看登录模块」 → 要工具 → 结果 → 回答
  模型第 2 次被请求时看到这句话，共请求 3 次
排队：「把测试修好」 → 要工具 → 结果 → 要工具 → 结果 → 回答 → 「只看登录模块」 → 回答
  模型第 4 次被请求时看到这句话，共请求 4 次
```

Pi 把它们叫作 steering 和 follow-up。两条队列要在不同的时刻查看，循环就自然分成了两层：

```ts
while (true) {                                      // 外层：本来要停了，还有排队的吗
  let needsReply = true;
  while (needsReply || pending.length > 0) {        // 内层：有工具结果要看，或有人插话
    for (const message of pending) await append(message);
    const reply = await streamReply(messages, config, emit);
    messages.push(reply);                           // 模型的话先进历史，结果才能跟在它后面
    const calls = toolCallsOf(reply);
    // ……跑完这一批工具，把结果追加进去……
    needsReply = calls.length > 0;
    pending = await getSteering();
  }
  pending = await getFollowUp();
  if (pending.length === 0) return;
}
```

这里省去了错误处理、截断处理和事件发送，完整代码在 `src/loop.ts`，112 行。

内层转一圈就是“一轮”：模型说一次话，加上它要的那批工具。内层停下，说明模型觉得自己做完了；外层再问一句，还有没有别的事。

模型的回复出错或被取消时，两层一起退出，也不再看队列。网络刚断，不该接着把排队的话发出去再错一次。那些话留在队列里，由界面还给输入框。只有一种情况拦不住：工具跑到一半时取消，循环收尾时仍会取走一条插话。第 20 课会写怎么避开。

## Pi 还多想了什么

[Pi 的循环](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L172-L330)骨架相同，多出来的几处都是真实使用里逼出来的。

**一次只送一条。** 用户连着插了三句，Pi 默认一轮只取一句，模型答完再取下一句；也可以改成一次全送。源码里没有说明原因。好处是后面两句还在队列里，用户来得及取回去；代价是多请求两次。第 20 课比较了这两种送法。

**准备下一轮时，再看一次队列。** 开始下一轮之前，Pi 可能要先压缩历史，这要调用一次模型，得花上好几秒。用户很可能就在这时开口，所以压缩完它会[再看一次队列](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L210-L215)。这里还藏着一个细节：压缩之前已经取到过一条，这次就不再取，否则“一次只送一条”会变成两条。

**工具可以宣布到此为止。** 一批工具全都带着 `terminate` 标记时，内层直接停下，不再请求模型。比如一个“提交最终答案”的工具，跑完了就没有必要再让模型说句“已提交”。必须是全部都带才算，有一个没带，就说明还有结果要给模型看。这一条 `mini-pi` 也做了。

## 什么时候用不上两层

脚本里调一次、跑完就退的 Agent，没有人会中途说话，一层循环足够。[上一个系列的最小循环](/learn/agent-zero-to-one/minimal-pi-agent-loop/)就只有一层。

只要有人坐在屏幕前，两层就用得上。第一次等三十秒的时候，你就会想补一句话。

循环现在能跑，但外面的人看不见里面在干什么：界面怎么知道该转圈，会话怎么知道该存盘？下一课让循环把每一步都报出来。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/02-queues.ts          # 插话和排队的区别，不需要模型
node lessons/02-skip-or-wait.ts 10 # 跳过还是做完，要接真实模型
node --test src/loop.test.ts
```

第一个脚本如果设了 `LLM_BASE_URL` 和 `LLM_MODELS`，会顺带测三种消息顺序。第二个脚本读 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，用到了第 05 课才写的模型适配。

本课的数字来自 2026-12-28。任务只有一种，插的那句话也只有一种；“跳过会丢活”在这个小模型上很明显，换个任务丢多少，要重新测。

## 参考资料

- Pi 1.12.0，[`packages/agent/src/agent-loop.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L172-L330)：两层循环。
- Pi 1.12.0，[`packages/agent/src/agent.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L151-L182)：两条队列，以及一次送几条。
- Pi，[`packages/agent/CHANGELOG.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md)：0.32.0 拆成两条队列，0.58.4 改为等整批工具跑完。
- [How Pi works](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/how-pi-works.md)：官方对一轮、插话和排队的说明。
