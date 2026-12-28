---
title: "四个文件都读对了，模型却全安错了名字"
description: "工具可以同时跑，先跑完的先告诉界面，但交给模型的结果必须按发起的顺序排。还有，为什么一个要排队的工具会拖住整批"
date: 2026-12-28 08:35:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-parallel-tool-order
permalink: /learn/build-pi-agent/pi-parallel-tool-order/
categories: [AI]
tags: [ai-agent, pi, parallel-tools]
image:
  path: /assets/img/pi-parallel-tool-order/cover.webp
  alt: "餐厅出菜口，四盘菜先后做好，服务员按点单的顺序把它们摆上长桌"
toc: true
---

模型同时读四个文件：north、south、east、west，每个里面是一个数字。四个结果都正确，编号也都对得上，只是交回去时顺序倒了过来：先 west，最后 north。

然后问它四个数字分别是多少。按发起顺序交回、倒过来交回，各跑 10 次，都经过本地网关：

| | 按发起顺序交回 | 倒过来交回 |
| --- | ---: | ---: |
| gpt-5.4-mini | 10 次全对 | 10 次全对 |
| Claude Haiku 5.5 | 10 次全对 | 10 次全对 |
| Gemini 4 Hydrogen | 10 次全对 | **10 次全错** |

错法也完全一样：它按收到的先后，把 west 的数字当成了 north 的。没有报错，数字都是真的，只是全安错了名字。

工具一起跑，最先跑完的往往不是最先发起的。这一课就是要让它们一起跑，又不让这种事发生。

## 界面看谁先做完，模型看谁先发起

三个工具，分别要 300、100、200 毫秒。挨个跑要 600 毫秒，一起跑：

```text
   0 ms  开始 慢
   0 ms  开始 快
   0 ms  开始 中
 100 ms  结束 快
 200 ms  结束 中
 300 ms  结束 慢
交给模型的顺序：慢、快、中；一共 300 ms，挨个跑要 600 ms
```

总时间等于最慢的那个。注意里面有两种顺序：

- **结束事件**按完成的先后发。界面在 100 毫秒时就能给“快”打上勾，不用等到 300 毫秒三个一起亮。
- **结果消息**按发起的先后排。模型要等三个都齐了才会看到它们，提前排好并不耽误时间。


做到这一点只要几行。`Promise.all` 返回的数组，本来就按传进去的顺序排，和谁先完成无关；结束事件则由每个工具自己跑完时发出：

```ts
const runs: (() => Promise<Outcome>)[] = [];
for (const call of calls) runs.push(await start(call));
outcomes.push(...(await Promise.all(runs.map((run) => run()))));
```

`start` 只做执行前的检查，返回一个还没开跑的函数；最后一行才让它们一起跑。

Pi 走过弯路。有一段时间，它的结束事件发得偏晚，工具跑完了，界面还在转圈。[更新日志](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md#L454)里那次修正，改成的正是上面这样：跑完一个报一个，结果消息仍按原来的顺序。我把同样三个工具交给 Pi 1.12.0，两边的事件顺序完全相同。

## 编号对得上，为什么还会认错

每个结果都带着调用的编号，照理说怎么排都能找到主人。

Gemini 的结果为什么会错，我只查到一部分。我走的是 OpenAI 格式，网关要把它转成 Gemini 自己的格式。编号可能在转换时丢了，也可能传过去了但模型没用，从外面分不清。

不过 Pi 的源码里有一条旁证：它直接连 Gemini 时，[只给一部分型号带编号](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/google-shared.ts#L207-L215)，比如 Gemini 3 及以后的；更早的型号只有工具名和内容。四个调用都叫 `read`，剩下能用来区分的就只有顺序。

这也说明了为什么该由执行器来保证顺序。你没法知道中间哪一层会丢掉编号，而按发起顺序排，编号丢了也不要紧。

## 不是所有工具都能一起跑

读文件可以同时跑，有些不行。Pi 的例子里有一个[井字棋工具](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/extensions/tic-tac-toe.ts#L8-L15)：模型在一次回复里依次要求“光标右移、下移、落子”。三个一起跑，落子可能在移动之前完成，棋子就下错了格子。

另一个例子是向用户提问的工具。同时弹出两个问题，两个框会抢同一个键盘。Pi 的提问示例就因此[改成了排队](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L2183)。

所以工具可以标一个 `mode: "sequential"`。规则出人意料地粗：一批里只要有一个这样的工具，**整批都挨个跑**，包括跟它没关系的那些。

六个工具，每个 100 毫秒，只把最后一个标成要排队：

```text
都能并行：100 ms；最后一个标成 sequential：610 ms
```

为什么不只让它自己排队，其他五个照样并行？因为程序不知道“没关系”是不是真的。模型写下的顺序是“改配置、跑迁移、问用户要不要继续”，提问排在最后，很可能就是要等前两步的结果。标了排队的意思是“我在乎前后”，而它在乎的是谁，工具定义里没有写。

更细的办法有，比如让每个工具说明自己会碰哪些东西，碰同一个的才排队。Pi 对改文件就是这样：不标 `sequential`，而是在工具内部[按文件排队](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/write.ts#L66-L74)，改不同的文件仍然可以同时进行。第 11 课会写这个队列。

选择时可以这样分：几个工具会抢同一样具体的东西，比如某个文件，就在工具里面排队；在乎的是整批的先后，才用 `sequential`。

## 审批会让所有人一起等

上面代码里有个不起眼的 `await start(call)`。它在循环里，意味着校验和 `before` 钩子是**一个一个来的**，全部过关以后才一起开跑。

假设第三个调用要等用户点“允许”，用户花了 200 毫秒。三个工具本身都不花时间：

```text
   0 ms  开始 慢
   0 ms  开始 快
   0 ms  开始 中
 210 ms  结束 慢
 210 ms  结束 快
 210 ms  结束 中
```

前两个早就可以跑了，却陪着等到最后。真人点一次“允许”要好几秒，差别会很明显。

换来的好处是，用户一次只面对一个问题，而且全部问完之前，没有工具开始跑。看到第三个调用不对劲，按下取消，前两个也还没动手。Pi 选的也是这个顺序，[类型定义](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L308-L318)里写着：先依次检查，再同时执行。

这里顺带有个事件上的细节：`tool_start` 在检查之前就发了。界面显示“开始”时，工具可能还在等审批。要显示“等待确认”，得由审批的那段代码自己告诉界面。

三个工具同时在跑，用户这时按下了 Esc。跑完的、跑到一半的、还没开始的，各自该怎么收场？下一课处理取消。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/08-parallel.ts      # 离线：时间线、和 Pi 对比、排队、审批
node --test src/execute.test.ts

# 结果换顺序的实验要接真模型
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/08-parallel.ts 10
```

毫秒数取整到 10，每次跑会差一二十毫秒。Gemini 那一行只代表我用的这条线路，换一条可能就带上了编号。

## 参考资料

- Pi 1.12.0，[`agent-loop.ts` 的 `executeToolCallsParallel`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L592-L660)：依次检查、同时执行、按发起顺序交回。
- Pi 1.12.0，[`agent-loop.ts` 的 `executeToolCalls`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L518-L533)：有一个要排队就整批排队。
- Anthropic，[Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use)：一次回复里的多个调用怎样交回结果。
