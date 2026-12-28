---
title: "事件一个没少，存档却一条都没写进去"
description: "循环只管往外报事件，界面、存档和统计各自去听。难处在于：监听的人慢了，循环要不要等"
date: 2026-12-28 08:10:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-turn-events
permalink: /learn/build-pi-agent/pi-turn-events/
categories: [AI]
tags: [ai-agent, pi, event-stream]
image:
  path: /assets/img/pi-turn-events/cover.webp
  alt: "小站台上，站务员每发一趟车就敲一次钟，等记账的人写完这一笔才放下一趟"
toc: true
---

我给 `mini-pi` 加了存档：每有一条新消息，就写进文件。跑一次，屏幕上一切正常，工具执行了，回答也出来了。打开文件，是空的。

```text
存档要 20 毫秒一条，程序在 agent_end 后立刻退出：
  发完就不管  ：退出时存下 0 条
  循环等监听者：退出时存下 4 条
```

两行之间只差一个 `await`。这一课讲循环该往外报什么，以及报完以后要不要等。

## 为什么要有事件

最早的循环里，我直接写了 `console.log`。接着要存档，加一行；要在界面上显示“正在执行”，再加一行；要统计 token（模型计量文字的单位，费用按它算），又加一行。循环本来只有几十行，很快就看不出哪些是循环、哪些是显示。

改成事件以后，循环只负责说“发生了什么”，谁关心谁去听：

```ts
await emit({ type: "tool_start", toolCallId: call.id, toolName: call.name, args: call.arguments });
const output = await tool.execute(call.arguments, { toolCallId: call.id, signal });
```

问一句“有哪些文件？”，模型调用一次工具再回答，一共会发出下面这串事件。左边是我写的，右边是真的 Pi 1.12.0，用同一份脚本各跑一遍。为了好对照，连续的 `message_update` 合成了一行，Pi 的 `tool_execution_start` 简写成 `tool_start`：

```text
mini-pi                        Pi 1.12.0
agent_start                    agent_start
turn_start                     turn_start
message_start:user             message_start:user
message_end:user               message_end:user
message_start:assistant        message_start:assistant
message_update:assistant       message_update:assistant
message_end:assistant          message_end:assistant
tool_start                     tool_start
tool_end                       tool_end
message_start:toolResult       message_start:toolResult
message_end:toolResult         message_end:toolResult
turn_end                       turn_end
turn_start                     turn_start
message_start:assistant        message_start:assistant
message_update:assistant       message_update:assistant
message_end:assistant          message_end:assistant
turn_end                       turn_end
agent_end                      agent_end
```

18 行完全对得上。

它们是三层括号，一层套一层：

- **agent**：从用户说话到全部干完。
- **turn（一轮）**：模型说一次话，加上它要的那些工具。
- **message** 和 **tool**：一条消息、一次工具执行。

括号必须成对。界面看到 `tool_start` 就转圈，等到 `tool_end` 才停；少发一个，圈就永远转下去。取消和报错时最容易漏，所以循环里出错的那条分支也要先发 `turn_end`、再发 `agent_end`。

## 存档该听哪一个

用户和工具的消息也有 `message_start` 和 `message_end`，看上去多余：它们又不是一段段到的，一开始就是完整的。

这样做，是为了让存档只听一种事件。**把所有 `message_end` 里的消息按顺序收起来，得到的就是这次新增的全部历史。** 不用管这条是谁说的，也不用在三个地方各写一遍保存。

我给它写了一条测试：收集事件里的消息，和循环返回的消息逐条比较，必须一模一样。

Pi 走得更彻底。它的 `Agent` 对象有一份 `state.messages`，这份历史并不是循环写进去的，而是 `Agent` 自己听事件听来的：[收到 `message_end`，才追加一条](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L581-L595)。界面、存档和 `Agent` 自己的状态，读的是同一条事件流，不会出现界面上有、历史里没有的消息。

## 循环要不要等监听的人

回到空文件。存一条要 20 毫秒，循环发完事件就往下走，整轮跑完只要一两毫秒。`agent_end` 一到，程序退出，四条都还在路上。

让循环等，就一条不少。但等也有代价。假设回答一共 400 个字符，每次只来 4 个，界面每收到一小段就花 5 毫秒重画：

```text
  不等  ：循环用了 1 毫秒，结束时画了 0 次
  等界面：循环用了 560 毫秒，结束时画了 100 次
```

界面慢，整个 Agent 都跟着慢。用真模型时，这 560 毫秒大多藏在网络等待里，看不出来；监听的人要是每次都去写一次远程日志，就很明显了。

Pi 在这件事上改过主意。[0.65.0 的更新日志](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md#L520-L524)写着一条不兼容的改动：循环从此会依次等每个监听函数跑完。同一条还区分了两个时刻：

- `agent_end` 是最后一个事件；
- 等所有人处理完 `agent_end`，才算真正空闲，`prompt()` 才返回。

中间这一小段，正好留给最后一次存盘。

我照它的选择：**循环一律等，监听的人自己负责快。** 存档必须等到写完；画界面的只记下“有变化”就马上返回，真正的重画隔十几毫秒做一次。第 19 课会这样写。

反过来的设计也成立：循环不等，存档的人自己排队，退出前再统一等一次。代价是每个监听者都要记得写这段收尾，忘了的那个，就会得到一个空文件。

## 顺手存下的消息，过后会变

还有一个不看源码想不到的坑。`message_update` 每次都带着“到目前为止的整条消息”，那么把它收起来，过后再看呢？

我让真的 Pi 一段段地输出 60 个字，把每次更新里的消息对象直接存进列表，另外抄一份当时的文字，跑完再比：

```text
真 Pi：收着 17 份 message_update 里的消息，跑完再看，15 份内容变了
```

Pi 发事件时只[拷贝了最外面一层](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent-loop.ts#L442-L450)，里面的文字块还是同一个对象。后面的字继续写进这个对象，早先收下的那几份也跟着变长。

这多半是为了省事省内存：每来几个字就把整条消息深拷贝一遍，消息越长越贵。它没有错，只是要知道怎么用：**`message_update` 拿来马上画，要留着的等 `message_end`。**

`mini-pi` 的假模型每次都给一份新拷贝，教学代码不在乎这点开销。后面接真模型时，还要处理这笔开销。

## 这些事件将来给谁用

| 谁在听 | 听什么 |
| --- | --- |
| 终端界面 | `message_update` 画字，`tool_start` / `tool_end` 画进度 |
| 会话存档 | `message_end`，一条一行 |
| 用量统计 | 助手消息的 `message_end`，里面带着 token 数 |
| 别的程序 | 全部事件，原样输出成一行行 JSON，第 21 课 |

循环不知道它们存在，它们也改不了循环。真要插手，比如拦下一次危险的删除，不能靠监听：事件是“已经发生了”，听到时往往来不及。那需要另一种接口，第 07 课的钩子。

到这里，内核的三件事齐了：假模型、两层循环、事件。写它们的时候，我都当模型的回答已经整整齐齐。下一课换上真的流：工具参数只到了一半，比如 `{"path": "src/lo`，界面却得马上显示它。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/03-events.ts            # 和 Pi 对比事件、慢监听者、被改动的消息
node --test src/loop.test.ts         # 循环的 6 条测试
```

毫秒数会随机器变化，条数不会。

## 参考资料

- Pi 1.12.0，[`packages/agent/src/types.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/types.ts#L528-L562)：全部事件的定义。
- Pi 1.12.0，[`packages/agent/src/agent.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L574-L629)：从事件还原状态，再逐个等待监听者。
- Pi，[`packages/agent/CHANGELOG.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/CHANGELOG.md)：0.65.0 起，循环会等监听者做完。
