---
title: "按了一下方向键，正在跑的任务被取消了"
description: "模型干活时用户还在打字：字节怎样拼成按键，粘贴为什么会变成好几次回车，取消以后没送出去的话去了哪里"
date: 2026-12-28 09:35:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-typing-while-running
permalink: /learn/build-pi-agent/pi-typing-while-running/
categories: [AI]
tags: [ai-agent, pi, terminal-input]
image:
  path: /assets/img/pi-typing-while-running/cover.webp
  alt: "邮局柜台前，分拣员把撕成两半的信封对齐拼好，旁边的托盘里放着几封还没寄出、正要退还给寄信人的信"
toc: true
---

模型正在跑测试，用户按了一下 ↑，想改改刚打的字。任务停了，输入框里多出两个字符：`[A`。

键盘没坏，代码也很常见：

```ts
process.stdin.on("data", (chunk) => {
  if (chunk.toString() === "\x1b") agent.abort();      // Esc 取消
  else if (chunk.toString() === "\x1b[A") cursorUp();  // ↑
  else insert(chunk.toString());
});
```

↑ 在终端里不是一个字节，是三个：`ESC`、`[`、`A`。它们通常一起到，偶尔会被拆开，比如隔着 SSH 的时候。程序先收到一个孤零零的 `ESC`，就当用户按了 Esc 键，取消任务；接着收到 `[A`，当成文字插进输入框。

这一课让 `mini-pi` 能边跑边打字。插话和排队在循环里怎么走，[第 02 课](/learn/build-pi-agent/pi-two-level-loop/)已经讲过，这里只管队列两头：按键怎么认出来、放进去，取消以后没送出去的话怎么拿回来。

队列和运行状态要有地方放，循环本身却不记事，每次调用都从头来。所以先给它包一层，叫 `Agent`（`src/agent.ts`）：它记着对话历史和两条队列，知道现在是不是在跑，也管着取消用的信号。界面只和它打交道：`prompt()` 开始一次任务，`steer()` 插话，`followUp()` 排队，`takeQueued()` 把还没送出去的话取回来，`abort()` 取消，`waitForIdle()` 等它停稳。

## 一段字节不等于一次按键

我用上面那段代码测了几种情况，再和拼装以后的结果比：

| 到达的字节 | 一段当一个键 | 先拼装 |
| --- | --- | --- |
| ↑ 拆成两段，隔 3 毫秒 | Esc，文字 `[A` | ↑ |
| “你”的三个字节被拆开 | 乱码 | 你 |
| “好”和回车挤在一段 | 文字“好⏎”，没有提交 | 好，回车 |

第三行是反过来的毛病：打字快，两个键挤进同一段，回车就丢了。

拼装的规则不复杂：以 `ESC [` 开头的，一直读到字母或 `~` 才算完；`ESC` 后面直接跟着别的字符，是按住 Alt 再按那个键，比如 Alt+回车就是 `ESC` 加回车符；普通文字读到下一个控制字符为止；不够一个完整按键就留着，等下一段。汉字被拆开的问题交给 Node 自带的 `StringDecoder`。

难的只有一个：**收到一个单独的 `ESC`，它是 Esc 键，还是 ↑ 的前三分之一？** 字节完全一样，只能等。等多久都有代价：

| ↑ 的两段隔了多久 | 等 10 毫秒 | 等 100 毫秒 |
| --- | --- | --- |
| 3 毫秒 | ↑ | ↑ |
| 30 毫秒 | **Esc，文字 `[A`** | ↑ |

等得短，网络一慢就误判；等得长，每次按 Esc 都要慢这么久才有反应。Pi 按环境选：[本机等 10 毫秒，SSH 里等 100 毫秒](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/terminal.ts#L142-L159)，还留了一个环境变量给更慢的网络。`mini-pi` 照抄了这两个数。

Pi 还会向终端申请另一套键盘协议（Kitty keyboard protocol），在支持它的终端里，按 Esc 会发出一条完整的序列，不用猜。`mini-pi` 没有做这一步。

## 粘贴三行，发出去两句

从日志里复制三行报错，粘贴进输入框，一次回车都没按：

```text
没有标记：已经发出去 2 句，输入框里是 [">   at main.ts:3"]
有标记：已经发出去 0 句，输入框里是 ["> TypeError: x is undefined","    at login.ts:12","    at main.ts:3"]
```

终端会把粘贴内容里的换行[换成回车符](https://github.com/xtermjs/xterm.js/blob/6.0.0/src/browser/Clipboard.ts#L13-L15)再发给程序，和按回车键发出的字节一模一样。于是第一行成了新任务，第二行成了插话，模型已经拿着半截报错开始干活了。

程序启动时向终端输出 `\x1b[?2004h`，终端就会在粘贴内容前后加上标记：开头 `ESC [200~`，结尾 `ESC [201~`。标记之间不管有多少回车，都算一次粘贴。结尾标记自己也可能被拆成两段，所以同样要先拼再认。

粘贴 500 行又是另一个问题：输入框比屏幕还高，上一课的“只重画变化的行”就失效了。`mini-pi` 最多显示光标附近的 8 行。Pi 的做法更省地方：[超过 10 行或 1000 个字符](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/components/editor.ts#L1249-L1267)，输入框里只放一个 `[paste #1 +500 lines]`，提交时再换回原文。

## 两种回车

按键能认准了，接下来定回车做什么。模型空闲时，回车就是开始新任务。它在干活时，回车有两种意思：

- **回车**：插话。这一批工具跑完就送进去。
- **Alt+回车**：排队。等它全部干完再送。

Pi 也是这样分的。插话用最顺手的键，大概因为人在它干活时开口，多半是看到它走偏了。

还没送出去的话要显示出来，否则用户不知道它是没收到，还是在等：

```text
|> 把测试修好
|我先跑测试。
|… run_tests {}
|插话：只看登录模块
|排队：修完再写个总结
|──────────────────────────────────────────────────
|> 顺便
```

此刻按 Esc。工具停下，两句没送出去的话回到输入框，排在“顺便”前面，用户可以改，也可以删：

```text
|> 只看登录模块
|  修完再写个总结
|  顺便
```

## 先取消，还是先取走

上面这一步，第一反应会写成：取消，等它停稳，再把队列里剩的话取出来。

```ts
agent.abort();
await agent.waitForIdle();
giveBack(); // 取走队列里的话，填回输入框
```

三种写法，我都在两个时机下试了一遍。用户都是先插一句“只看登录模块”，然后取消：

| 写法 | 模型正在说话时取消 | 工具正在跑时取消 |
| --- | --- | --- |
| 不管队列 | 混进下一次提问 | **进了历史，没人回答** |
| 停稳了再取 | 还给用户 | **进了历史，没人回答** |
| 先取走，再取消 | 还给用户 | 还给用户 |

第二种写法一半时候是对的，这种错最难查。

差别在循环怎么停下来。模型说话时被取消，循环直接退出，不再看队列。工具在跑时被取消，工具会先交回一条“被取消”的结果，循环把它写进历史，然后照常看一眼有没有插话，把队列里那句也收进了历史；接着请求模型，才发现已经取消。

那句话就这样留在历史里：用户以为它没发出去，模型下一轮却会看到。真 Pi 的 `Agent` 也一样，我用装好的 pi-agent-core 1.12.0 跑，不动队列直接取消，历史里同样多出这条用户消息，后面跟着一条被取消的空回答。

所以顺序只能反过来：

```ts
if (key.name === "escape" && agent.running) {
  giveBack(); // 先取走再取消。反过来，循环收尾时会把它们当成插话送进历史
  agent.abort();
}
```

Pi 的界面[正是这个顺序](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/modes/interactive/interactive-mode.ts#L5111-L5130)：清空队列，填回输入框，最后才取消。它给外部程序的接口文档也专门提醒：[先发 `clear_queue`，再发 `abort`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc-commands.md#L128)。

## 刚好说完的那一瞬间

还有一个更窄的缝。循环最后看一次队列，是空的，于是宣布结束。监听事件的函数还在忙，比如正在存盘，这时用户按了回车。程序看到的状态仍是“运行中”，就把话放进队列。可循环已经不会再看队列了。

`agent_end` 是循环宣布结束时发的事件（第 03 课讲过）。我在监听它的函数里往队列放一句话，来模拟这一刻：

```text
mini-pi 的 Agent：请求模型 2 次，队列里剩 0 句
pi-agent-core 1.12.0 的 Agent：请求模型 1 次，队列里还有话
```

pi-agent-core 的 `Agent` 把话留在了队列里。这不算疏漏：Pi 把补救放在外面一层，每次运行结束后[再查一次队列](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/agent-session.ts#L2176-L2178)，有话就接着跑，因为那一层本来就要决定是否重试、是否压缩。直接用 pi-agent-core 搭界面的人，要自己补上。`mini-pi` 没有单独的那一层：压缩接在每次请求之前，失败了也不自动重跑。所以这个补救就写在 `Agent` 里：

```ts
do {
  await runLoop(this.messages, next, { ...config, getSteering, getFollowUp });
  next = this.#steering.length > 0 ? [] : this.#followUp.splice(0, 1);
} while (!aborted && endedWell && (next.length > 0 || this.#steering.length > 0));
this.#followUp.unshift(...next); // 取出来却没有跑成的，放回队列
```

有插话时 `next` 是空的，因为循环一开始就会自己去取插话。`endedWell` 表示最后那条回答不是出错或被取消。出错停下时不接着跑，剩下的话由界面还给输入框。

## 一次送几句

用户连插三句，Pi 默认一轮只送一句。我原来猜这是怕模型只答最后一句，还把这个猜想写进了代码注释。后来测了一下：三个互不相关的小问题，一起送和一句一句送，三个模型每组 10 次。

| 模型 | 三句一起：都答到 | 一句一句：都答到 | 输入 token（一起 / 分开） |
| --- | ---: | ---: | ---: |
| gpt-5.4-mini | 10/10 | 10/10 | 89 / 261 |
| Claude Haiku 5.5 | 10/10 | 10/10 | 100 / 295 |
| Gemini 4 Hydrogen | 10/10 | 10/10 | 107 / 353 |

一句都没漏，分开送还多花了两倍的输入 token。这几个问题很简单，换成互相矛盾的要求会怎样，我没有测。注释已经改掉了。

一句一句送仍有一个实在的好处：后面几句还在队列里，用户可以反悔。Pi 有单独的按键（默认 Alt+↑）把它们取回输入框，任务照常跑；`mini-pi` 没做这个键，要取回只能按 Esc，正在跑的任务也一起取消。默认值我保留了，理由换成了这一条。

到这里，`mini-pi` 能在终端里一边干活一边听人说话了。可很多时候，屏幕前并没有人：CI 里跑一次就退，编辑器在后台启动它，另一个程序要读它的每一步。下一课让同一个内核接上这三种用法。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/20-typing.ts           # 按键、粘贴、取消，不需要模型
node lessons/20-queue-modes.ts 10   # 一次送几句，要接真实模型
node --test src/agent.test.ts src/ui/ui.test.ts src/modes/modes.test.ts
```

第二个脚本读 `LLM_BASE_URL`、`LLM_API_KEY` 和 `LLM_MODELS`（逗号分隔）。三个模型都经过本地网关，数字来自 2026-12-28。脚本会打印响应里的 `model` 字段，这次依次是 `gpt-5.4-mini-2026-03-17`、`claude-haiku-5-5`、`gemini-4-hydrogen`。

输入解析在 `src/ui/input.ts`，编辑器在 `src/ui/editor.ts`，界面在 `src/modes/interactive.ts`。被拆开的按键，是我隔一段时间分两次送进程序的，没有统计真实 SSH 里多久会拆一次。

## 参考资料

- Pi 1.12.0，[`packages/tui/src/stdin-buffer.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/stdin-buffer.ts#L322-L442)：拼装按键和粘贴，开头的注释写了为什么需要它。
- Pi 1.12.0，[`packages/tui/src/components/editor.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/components/editor.ts#L1211-L1277)：处理粘贴。
- Pi 1.12.0，[`packages/agent/src/agent.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/src/agent.ts#L151-L182)：两条队列。
- [XTerm Control Sequences：Bracketed Paste Mode](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html#h2-Bracketed-Paste-Mode)：粘贴标记的定义。
