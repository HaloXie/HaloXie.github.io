---
title: "接上 head -1，读的人走了，Agent 还在替它干活"
description: "同一个内核接命令行、JSON 事件流和 RPC：难处不在内核，在标准输出这根管道——它会被污染、切错、写断和截短"
date: 2026-12-28 09:40:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-one-core-many-modes
permalink: /learn/build-pi-agent/pi-one-core-many-modes/
categories: [AI]
tags: [ai-agent, pi, json-rpc]
image:
  path: /assets/img/pi-one-core-many-modes/cover.webp
  alt: "一台水泵接出三根不同的水管，其中一根的另一头已经没人，管理员伸手去关这一路的阀门"
toc: true
---

我让 `mini-pi` 把每个事件写成一行 JSON，再接上 `| head -1`，只看第一行。`head` 拿到一行就退出，后面没有人读了。

任务要请求模型 6 次。读的人走了以后，三种写法的结果是：

| 写法 | 退出码 | 发生了什么 |
| --- | ---: | --- |
| 什么都不管 | 1 | 进程崩掉，打出一屏 `Error: write EPIPE` |
| 忽略写入错误 | **0** | **6 次全部请求完，工具也都跑了** |
| 停下任务 | 1 | 只请求了 1 次 |

第二种最像“修好了”：没有报错，退出码是 0。实际上它在没人看的情况下继续花钱、继续改文件。

内核一行都没动，出问题的是它和外面之间的那根管道。这一课给同一个 `Agent` 接上三种用法，把管道上的坑逐个踩一遍。

## 三种用法，同一个内核

第 03 课让循环把每一步都报成事件，第 20 课的 `Agent` 管排队，也管取消。剩下的只是换一个监听者：

- **打印**：`mini-pi -p "…"`，只把最后的回答写出来，给人看，也给脚本用。
- **JSON 事件流**：每个事件一行 JSON，跑完就退。CI 用它记录过程。
- **RPC**（远程过程调用，这里指用一来一回的消息操控另一个进程）：进程一直开着，从标准输入收命令，往标准输出发回应和事件。编辑器插件用它。

JSON 模式的主体只有这么多：

```ts
export async function jsonMode(agent: Agent, prompt: string, output: Output) {
  agent.subscribe((event) => output.line(toWire(event)));
  await agent.prompt(prompt);
  await output.line({ type: "agent_settled" });
  // ……按最后一条消息决定退出码……
}
```

循环会等每个监听者处理完，所以对方读得慢时，`output.line` 不返回，循环也跟着慢下来，不会把几百兆事件堆在内存里。第 03 课的那个 `await`，在这里又用上了。

三个模式加起来一百多行。篇幅都花在下面这些事上。

## 标准输出会被别人写进东西

我在一个工具里留了一行 `console.log("debug: 正在跑测试")`。读 JSON 的程序看到：

```text
直接写标准输出：75 行，解析失败 5 行，第一处是“debug: 正在跑测试”；标准错误里有 debug 0 行
标准输出留给协议：70 行，解析失败 0 行；标准错误里有 debug 5 行
```

叫大家别写 `console.log` 没有用，工具、扩展、第三方库都可能写。办法是启动时就把标准输出换掉：

```ts
const raw = process.stdout.write.bind(process.stdout);
process.stdout.write = (...args) => process.stderr.write(...args);
```

原来的 `write` 只留在 `raw` 里，只有协议代码拿得到。其余的全部改道去标准错误，日志没有丢，协议也没有脏。

只要不是交互界面，Pi 在加载扩展之前就[把标准输出换掉](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/main.ts#L709-L713)。它管不到的是子进程：子进程如果直接继承标准输出，写的是同一个文件描述符，不经过这个函数。所以工具启动子进程时，要自己接管它的输出，`bash` 工具就是这样。

## 一行的边界在哪

JSONL 的约定是一行一条 JSON，用 `\n` 分隔。读的时候顺手会用 Node 自带的 `readline`。

有一种字符叫 U+2028，Unicode 的“行分隔符”，从网页或文档里复制的文字可能带着它，肉眼看不见。`JSON.stringify` 不会转义它，因为它在 JSON 字符串里本来就合法。而 `readline` 把它当成换行：

```text
node:readline：读出 2 行，能解析 0 行
只按 \n 切：    读出 1 行，能解析 1 行
```

一条消息断成两截，两截都不是 JSON。Node 的 `readline` 文档只列了 `\n`、`\r`、`\r\n` 三种换行，要看[源码](https://github.com/nodejs/node/blob/v26.15.0/lib/internal/readline/interface.js#L89)才知道它还会按 U+2028 和 U+2029 切。Pi 的协议文档为此[专门写了一段](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc.md#L50-L56)：不要用 `readline` 读。

自己按 `\n` 切，还有第二关。管道按字节送，不按行送。200 条中文记录，每 1000 字节到一段：

| 读法 | 读对 | 能解析，但字坏了 |
| --- | ---: | ---: |
| 每段各自切行 | 149 | — |
| 留着半行，等下一段拼上 | 166 | **34** |
| 再加上：半个汉字也留着 | **200** | 0 |

中间那种最危险。汉字占三个字节，切在中间时，两边都变成 `�`；JSON 照样解析成功，没有任何报错，只是有 34 条的内容悄悄坏了。

完整的读法十来行，`StringDecoder` 负责留住半个汉字：

```ts
const decoder = new StringDecoder("utf8");
let rest = "";
for await (const chunk of stream) {
  const lines = (rest + decoder.write(chunk)).split("\n");
  rest = lines.pop()!;
  yield* lines;
}
```

## 对方走了，和自己走得太快

回到开头的 `head -1`。对方关掉管道后，再写就会得到 EPIPE 错误。`mini-pi` 收到它就取消任务：停下正在说的话和正在跑的工具，退出码记 1。

我以为 Pi 会处理得很漂亮，就用装好的 pi 1.12.0 真跑了一次 `pi --mode json "…" | head -1`，连跑三次，结果都一样：标准错误里打出一段未处理的 `write EPIPE` 堆栈，退出码 1。

任务确实停了，只是停得难看。从[源码](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/output-guard.ts#L85-L93)看，它打算在写入失败时安静地退出。但 Node 在回调之后还会再发一个 `error` 事件，没有人监听就会崩。Pi 自己的[另一个文件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/utils/flush-stdout.ts#L12-L15)里写明了这一点，也留了监听，只是这里没有加。这是对照源码得出的判断，我没有逐步调试。

**对方已经不读了，就是一次取消，不是一个可以忽略的错误。**

反过来，自己退得太快也会丢东西。写 1 MB 到管道，马上 `process.exit()`：

| 谁在读 | 直接退出 | 等写入回调再退出 |
| --- | ---: | ---: |
| 命令行里的 `\| wc -c` | **65536 字节** | 1048577 字节 |
| Node 启动的子进程 | **0 字节** | 1048577 字节 |

`process.stdout.write` 返回，不代表写完了。Node 的[文档](https://nodejs.org/docs/latest-v26.x/api/process.html#a-note-on-process-io)写着：标准输出接的是管道时，在 POSIX 系统上是异步写入；接文件和终端时才是同步的。所以在自己的终端里怎么试都正常，一放进 CI 就少半截。这组数字来自 macOS，别的系统截在哪里会不同。

Pi 退出前会[写一段空字符串，等它的回调](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/output-guard.ts#L105-L108)。前面排着的都写完了，才轮得到它。

## 事件流会按平方变大

内核的流式事件带着“到目前为止的整条消息”，界面拿来就能画，很方便。原样写进管道，每来一小段就要重发一遍前面的全部内容：

| 回复长度 | 带整条消息 | 只发增量 |
| ---: | ---: | ---: |
| 500 字 | 222 KB | 16 KB |
| 2000 字 | 3084 KB | 62 KB |
| 8000 字 | **47491 KB** | 245 KB |

字数变成 4 倍，“带整条消息”那一列涨到十几倍。8000 字的回复要写 46 MB。

所以写进管道前要去掉整条消息，只留增量，收的一方自己拼。拼错了也不要紧，每条消息结束时会再给一份完整的，以它为准。Pi 的 [`toJsonEvent`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/modes/json-event.ts#L40-L61) 做的就是这件事。它还多留了一点：工具调用刚开始时，把工具的编号和名字带上，否则对方只收到一串参数碎片，不知道是谁的。

## RPC：成功不等于做完

RPC 多了一个方向：命令从标准输入进来。每条命令可以带一个 `id`，回应带着同一个 `id` 回去。一次发四条命令，最后一条故意写坏，收到的是：

```text
  回应 a prompt 成功
    事件 agent_start
  回应 b follow_up 成功
  回应 c prompt 失败：正在运行。用 steer 插话或 follow_up 排队
  回应 （没有 id） parse 失败：SyntaxError: Unexpected end of JSON input
    事件 turn_start
    ……
    事件 agent_end
    事件 agent_settled
```

这里有三个约定，漏掉一条，客户端就写不对。

**回应有 `id`，事件没有。** 事件说的是会话里发生了什么。a 开始的任务，后来又接着处理了 b 排进来的消息，这些事件算谁的？说不清，所以不标。

**`prompt` 的“成功”只表示收下了。** 要是等做完才回应，这期间就没法再发“取消”。任务有没有做完，看事件。

**等 `agent_settled`，不要等 `agent_end`。** `agent_end` 之后可能还有排队的消息、重试或压缩，会再跑一次。`agent_settled` 才表示不会再自己动了。

除了这三条，还有一个坑，我在真 Pi 上踩到了。照着命令行的习惯，把命令用管道送进去：

```bash
echo '{"id":"3","type":"prompt","message":"只回复 ok"}' | pi --mode rpc --no-session
```

回应是 `"success":true`，退出码是 0，却没有回答。`echo` 写完就关掉了管道，Pi 把标准输入关闭当作[请求退出](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc.md#L91-L95)，于是取消任务，正常收尾。`mini-pi` 的行为相同，那条回答的 `stopReason` 是 `aborted`。

这个设计有道理：编辑器崩溃时，标准输入会跟着关闭，后台的 Agent 就不会变成没人管的进程。只是用的人得知道，要一直开着标准输入，直到收到 `agent_settled`。只想问一句就走，用 JSON 模式。

## 什么时候用哪一种

| 你要什么 | 用哪种 |
| --- | --- |
| 脚本里拿一个最终答案 | 打印 |
| 记录过程、统计用量，中途不干预 | JSON 事件流 |
| 要插话、取消、查状态，或对方不是 Node 程序 | RPC |
| 对方就是 Node 程序，不需要隔离 | 直接用 `Agent` 类 |

到这里，前面写的模块可以拼成一个能用的命令行了，入口是 `src/cli.ts`。它能读、能改、能跑命令、能存档，也能被别的程序启动。

正因为能被别的程序启动，它也就会被别的程序杀掉。工具跑到一半，进程没了，再打开会话时，历史里有一个调用，却没有结果。下一课处理它。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/21-modes.ts            # 每个场景都另起子进程，用真的管道
node --test src/modes/modes.test.ts
```

接上模型以后，三种模式都可以真用（环境变量见目录里的 README）：

```bash
node src/cli.ts -p "这个目录是做什么的？"
node src/cli.ts --mode json "这个目录是做什么的？" | head -1
```

本课数字来自 2026-12-28，macOS，Node 26.15.0。和真 Pi 的比较用的是 pi 1.12.0，接 `gpt-5.4-mini`。

## 参考资料

- Pi 1.12.0，[RPC Mode](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc.md)：切行规则、命令和回应怎样对应、关闭。
- Pi 1.12.0，[JSON Event Stream](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/json.md)：每种事件的字段。
- Pi 1.12.0，[`core/output-guard.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/output-guard.ts)：接管标准输出。
- Pi 1.12.0，[`modes/rpc/jsonl.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/modes/rpc/jsonl.ts#L14-L55)：只按 `\n` 切行，注释写了为什么不用 `readline`。
- Node.js，[A note on process I/O](https://nodejs.org/docs/latest-v26.x/api/process.html#a-note-on-process-io)：标准输出什么时候是异步的。
