---
title: "错误里写清了正确的值，模型却 10 次都没再试"
description: "工具参数写错时，报错里少几个字，模型就把它当成答案转告用户。校验、执行前后的钩子该放在哪，错误文字怎么写"
date: 2026-12-28 08:30:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-tool-validation-hooks
permalink: /learn/build-pi-agent/pi-tool-validation-hooks/
categories: [AI]
tags: [ai-agent, pi, tool-errors]
image:
  path: /assets/img/pi-tool-validation-hooks/cover.webp
  alt: "钥匙匠把一把齿形不对的钥匙退回柜台，旁边整齐摆着三把能用的样板钥匙"
toc: true
---

用户说：“我们回复过、对方还没理我们的单子，给我 10 张。”模型调用 `list_tickets`，状态填了 `replied`。后端在查询之前先检查参数，不认这个值，工具返回：

```text
status：只能是 "open"、"waiting_customer"、"closed"，收到 "replied"
```

哪个字段、能填什么、收到了什么，全在里面。换成人，看一眼就知道该填 `waiting_customer`。

`gpt-5.4-mini` 跑了 10 次，**一次都没有重试**。它把这句话当成查询的结果，转告用户：

```text
当前工单状态只能查 open、waiting_customer、closed；你要的“我们已回复、对方未回应”对应的状态…
```

在同一句前面加上“list_tickets 没有执行，参数不对”，10 次全部改对。

## 同一个错误，七种写法

我固定了前面的对话：用户提要求，模型填错，工具返回错误。之后只换错误文字，看模型下一步做什么。每种写法经本地网关跑 10 次：

| 错误文字 | gpt-5.4-mini 改对 | Claude Haiku 5.5 改对 |
| --- | ---: | ---: |
| `Error` | 0 | 0 |
| 哪个字段不对 | 0 | 0 |
| 能用的值（开头那句） | **0** | 10 |
| 能用的值 + 收到的完整参数 | 0 | 10 |
| “参数不对” + 能用的值 | 8 | 10 |
| **“没有执行，参数不对” + 能用的值** | **10** | 10 |
| 上面这句 + 收到的完整参数 | 10 | 10 |

前两行两个模型都过不去，但过不去的样子不同。Haiku 会接着猜，两行加起来 20 次全猜错，比如填 `pending`，又是一个不存在的值。`gpt-5.4-mini` 碰到 `Error` 就停手；告诉它“status 无效”，10 次里 7 次再猜，还是错的。

中间两行最有意思。信息已经够了，Haiku 能改对，`gpt-5.4-mini` 不行。它缺的是另一件事：刚才那次调用到底算成功还是失败。

[第 05 课](/learn/build-pi-agent/pi-provider-adapters/)说过，OpenAI 的 Chat Completions 接口没有失败标记，`isError` 发不过去。这次两个模型走的都是这种接口，都只看到工具回了一句话，这句话读起来又很像一条说明。我猜这就是 `gpt-5.4-mini` 转告用户的原因。能确定的是：加上“参数不对”，10 次改对 8 次；再加上“没有执行”，10 次全对。8 和 10 在这么少的次数里分不出高下，但多写四个字不费什么，我把两句都留下了。

**错误文字要回答三个问题：执行了没有，哪里不对，怎样才对。**

在这个例子里，把收到的参数再附一遍，改对的次数没有变化。参数只有两项，又是模型自己刚写的。参数很长时有没有用，我没有测。这张表每格只有 10 次，也只有这一个错误场景，换个场景，次数会变。

至于工具定义怎么写，才能让模型第一次就填对，是[另一篇](/learn/agent-zero-to-one/good-agent-tool-schema/)的话题。这里只管填错以后。

## 校验器只做一件事：说出能照着改的话

每个工具都带着一份参数说明，用的是 JSON Schema，一种描述“JSON 该长什么样”的通用写法。`bash` 的是这样：

```ts
{ type: "object", properties: { command: { type: "string" } }, required: ["command"] }
```

`mini-pi` 的校验只有二十几行，支持其中最常用的几样：类型、必填、枚举、嵌套。它不返回“对或错”，返回一组句子，一句都没有就是通过：

```text
command：必填，没有收到
command：需要 string，收到 ["git","push","-f"]
```

所有问题一次说完，模型就不用改一处、撞一次、再改下一处。收到的值太长时只留开头 80 个字符，免得把整个文件又塞回对话里。

## 检查权限的钩子，放在校验后面

光有校验不够，有些调用格式完全正确，但不该执行，比如 `git push -f`。`mini-pi` 在执行前留了一个口子，叫 `before`。这种由外面塞进来、在固定时刻被调用的函数，一般叫**钩子**。

钩子放在校验前还是后？放前面看似更安全：越早拦越好。我写了个最常见的检查，命令里含有 `git push` 就拦下：

```ts
before: ({ args }) => {
  if (args.command.includes("git push")) return { block: "推送要用户自己来。改动留在本地，告诉用户可以推了" };
  args.command = `cd /work && ${args.command}`;   // 没拦下，就改一下参数再放行
}
```

然后给它四种参数，分别看先问钩子和先校验的结果：

```text
{"command":"git push -f"}
  先问钩子：拦下
  先校验：通过
{"command":["git","push","-f"]}
  先问钩子：放行
  先校验：command：需要 string，收到 ["git","push","-f"]
{"command":["git push -f"]}
  先问钩子：放行
  先校验：command：需要 string，收到 ["git push -f"]
{"cmd":"git push -f"}
  先问钩子：抛错 Cannot read properties of undefined (reading 'includes')
  先校验：command：必填，没有收到
```

先问钩子，只有第一种判对了。第二、第三种的 `command` 是数组，数组也有 `includes` 方法，只是意思变成了“有没有哪一项等于 `git push`”，于是放行。第三种最危险：钩子放行后，自己的下一行就把数组拼进字符串，成了 `cd /work && git push -f`，真的会推送。

先校验，后三种全部在门口被退回，钩子只会见到字符串。写钩子的人也就不用再防一遍奇怪的类型。

Pi 把钩子放在校验后面，还多一个理由。它的校验会[顺手改正类型](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/validation.ts#L44-L68)，因为模型常犯几种小错：

```text
{"limit":"10"} → {"limit":10}
{"files":"a.ts"} → {"files":["a.ts"]}
{"limit":null} → {}
```

钩子要是放在前面，看到的就不是最后执行的那份参数。`mini-pi` 不改正，直接退回去让模型重写：虽然多花一轮，但真正执行的参数和模型写的一模一样。模型总犯同一种小错时，Pi 的做法更省。

还有一点要注意：钩子可以改参数，改完以后**不会再校验一次**，上面例子里加的 `cd /work &&` 就没有再过校验。Pi 也一样，还专门有一条[测试](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/test/agent-loop.test.ts#L581)确认这一点。钩子是你自己的代码，可以信任；但钩子把参数改坏了，要自己负责。

## 钩子自己出错怎么办

执行前的钩子抛错，按“不执行”处理。检查权限的代码坏了，不能当成检查通过。

执行后也有一个钩子，叫 `after`，用来改结果，比如去掉输出里的密钥，或者写一条审计日志。它抛错时情况完全不同：**工具已经跑过了。**

要是只回一句“写审计日志失败”，再把这次调用标成失败，模型很可能以为部署没成功，又部署一次。所以执行器会先说清楚：

```text
bash {"cmd":"ls"} → 失败：bash 没有执行，参数不对： - command：必填，没有收到
bash {"command":"git push -f"} → 失败：没有执行：推送要用户自己来。改动留在本地，告诉用户可以推了
bash {"command":"ls"} → 成功：执行了 cd /work && ls
bash {"command":"deploy"} → 失败：bash 已经执行过，但处理结果时出错：写审计日志失败
shell {"command":"ls"} → 失败：shell 没有执行：没有这个工具。可用的有：bash
```

五种情况，前面都写明了执行过没有。Pi 1.12.0 在 `after` 抛错时，会用[错误文字替换掉整个结果](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L873-L905)，不提工具已经跑过，这一处我没有照抄。更好的做法是让结果照常交回、错误单独报告，第 18 课接扩展时会这样做。

第二行的拦截理由也值得看一眼。只写“禁止推送”，模型常常会换个命令再试；这里写了接下来该做什么。

把这些合起来，一个调用执行前要过的关是这样：

```ts
const args = structuredClone(call.arguments);
const problems = validate(tool.parameters, args);
if (problems.length > 0) return refuse(`${call.name} 没有执行，参数不对：\n${problems.map((p) => `- ${p}`).join("\n")}`);
const context = { call, tool, args, signal };
try {
  const verdict = await before?.(context);
  if (signal?.aborted) return refuse("没有执行：用户取消了");
  return verdict ? refuse(`没有执行：${verdict.block}`) : context;
} catch (error) {
  return refuse(`没有执行，执行前的检查出错：${messageOf(error)}`);
}
```

第一行先复制一份参数。钩子和工具怎么改，都不会动到对话历史里的那份，那里记的始终是模型当时写的内容。

一个调用已经管好了。可模型常常一次发起三四个调用，挨个等太慢。下一课让它们同时跑，再处理一个新问题：先跑完的那个，结果该排第几？

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/07-errors-hooks.ts     # 离线：钩子的位置、五种结果
node --test src/execute.test.ts     # 执行器的 7 条测试

# 错误写法的对比要接真模型
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/07-errors-hooks.ts 10
```

校验在 `src/validate.ts`，执行器在 `src/execute.ts`，`createExecutor({ before, after })` 的返回值直接传给循环的 `executeTools`。

## 参考资料

- Pi 1.12.0，[`agent-loop.ts` 的 `prepareToolCall`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L708-L779)：先校验，再问钩子。
- Pi 1.12.0，[`types.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L317-L341)：两个钩子的约定。
- Anthropic，[Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)：`is_error` 的用法。
