---
title: "回答只有 370 个字，屏幕却写了 222 KB，还多出一千多行"
description: "流式输出时怎样只重画变化的行：宽度算错会错位，滚出屏幕的行改不了，Pi 为此把默认界面换成了全屏"
date: 2026-12-28 09:30:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-terminal-diff-render
permalink: /learn/build-pi-agent/pi-terminal-diff-render/
categories: [AI]
tags: [ai-agent, pi, terminal-ui]
image:
  path: /assets/img/pi-terminal-diff-render/cover.webp
  alt: "车站的翻牌时刻表前，工人站在梯子上只翻动其中一行，另一名同事正准备把整块牌子拆下来重装"
toc: true
---

模型的回答是一小段一小段来的。最省事的画法，是每来一段就清屏，把历史、回答和输入框全部重写一遍。

我拿一条 370 字的回答试了一次，它分 94 次传过来，前面还有 30 行历史：

```text
清屏，全部重写：共 222.7 KB，每帧动 24.0 行，回滚区 1184 行，看不到输入框的中间画面 222 次
```

这 370 个字约 1 KB，写到终端的却有 222 KB。更糟的是往上一翻，多出 1184 行：内容比屏幕高，每重写一遍，就有十几行被顶进回滚区，也就是终端里往上翻才能看到的那部分。最早的几行历史，在里面重复了 94 遍。

这一课把 222.7 KB 降到 11.5 KB。途中会碰到两个坑，第二个坑没有完美的解法，Pi 最后换了一种界面。

## 为什么会闪

终端收到的是字节流，它不知道哪里算“一帧”。程序先发清屏，再发 24 行文字；终端可能在中间任何时候刷新画面，你就会看到一块没画完的屏幕。

我在内存里写了一个虚拟终端，假设它每收到 1024 字节就刷新一次，统计刷到了几次半成品。清屏重写的 94 帧里，有 222 次刷新时输入框还没画出来。真实终端的刷新时机各不相同，次数不会一样，但道理相同：**一帧写得越多，被看到半成品的机会就越多。**

选中文字也会受影响。以 kitty 为例，往某一行写字时，它会[清掉碰到这一行的选区](https://github.com/kovidgoyal/kitty/blob/v0.45.0/kitty/screen.c#L715-L719)。每帧都动 24 行，用户刚选中一段报错，下一段文字到了，选区就没了。

## 只写变化的行

办法是记住上一帧，逐行比较，只重写第一处变化到最后一处变化之间的行：

```ts
let first = lines.findIndex((line, i) => line !== old[i]);
let last = lines.length - 1;
while (last > first && lines[last] === old[last]) last--;

const appending = first > 0 && first === old.length;       // 新行还不存在，要换行过去
out = moveTo(appending ? first - 1 : first) + (appending ? "\r\n" : "\r");
out += lines.slice(first, last + 1).map((line) => `\x1b[2K${line}`).join("\r\n");
```

`\x1b[2K` 是“清掉这一行”。`moveTo` 根据记下的光标行号，写出“上移 3 行”或“下移 2 行”。这里省去了行数变少和改窗口大小的处理，完整代码在 `src/ui/render.ts`。

同样 94 帧：

| 画法 | 写出 | 每帧动几行 | 回滚区 | 看不到输入框 |
| --- | ---: | ---: | ---: | ---: |
| 清屏，全部重写 | 222.7 KB | 24.0 | 1184 行 | 222 次 |
| 清屏，只写最后 24 行 | 157.6 KB | 24.0 | 0 行 | 156 次 |
| 只写变化的行 | **11.5 KB** | **1.4** | 17 行 | 4 次 |

回滚区的 17 行是正常滚上去的历史，一行不重。

剩下的 4 次，靠一对标记处理：写之前发 `\x1b[?2026h`，写完发 `\x1b[?2026l`，请终端攒齐了再画。这叫[同步输出](https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md)，要终端支持才有用，所以不能只靠它。

还有一层是限速。每 3 毫秒来一段时，来一段画一段是 95 帧；限制成每 16 毫秒最多画一帧，只剩 23 帧，眼睛看不出差别。按键不受限制，立刻画，否则打字会发粘。

Pi 的间隔还会变：[取最近几帧耗时的中位数，乘以 2](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui.ts#L1446-L1451)，限制在 16 到 100 毫秒之间。会话很长、画一帧要 30 毫秒时，它就每 60 毫秒画一次，保证至少一半时间留给别的事。

## 第一个坑：算窄了会坏，算宽了只是难看

“上移 3 行”有个前提：程序以为的行数和屏幕上的行数一样。中文会打破它。

假设终端宽 20 列，程序用 `text.length` 按 20 个字折行。20 个汉字的 `length` 是 20，在屏幕上却占 40 列，终端会自己再折一次。程序以为写了一行，实际占了两行，下一帧就少移一行：

```text
按 length 折行
  |先读配置文件，再改端|
  |先读配置文件，再改端|
  |口号，最后重启服务。|
  |>                   |
按列宽折行
  |先读配置文件，再改端|
  |口号，最后重启服务。|
  |>                   |
```

第一行是上一帧留下的，再也擦不掉。说得越久，残留越多。

反过来，emoji 的 `length` 往往偏大：

```text
字符        length  占几列
  ok        2       2
  中文      2       4
  👨‍👩‍👧        8       2
  🇨🇳        4       2
  🇨        2       2
```

家庭 emoji 按 `length` 算是 8 列，实际只占 2 列。结果只是折行早了一点，画面不会错位。

**两种错误的代价不对称：算窄了，画面会坏；算宽了，只浪费几列。** 拿不准时就往宽里算。

表里最后一行是半面国旗。国旗由两个字符拼成，流式输出时可能先到一个。它单独出现时，Pi [按 2 列算](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/utils.ts#L290-L295)。注释写的理由也是宁可算宽，免得终端自动折行，画面跟着漂移。

`mini-pi` 的宽度函数只有三十来行，先用 Node 自带的 `Intl.Segmenter` 拆成人眼看到的字，再判断占 0、1 还是 2 列。印地语、泰语里一些会额外占列的符号没有处理，代码里写了这个限制。

万一还是超宽了呢？Pi 的常规模式很干脆：[恢复终端，写下日志，直接抛错退出](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-main-screen.ts#L610-L644)。错位的画面不会自己好，也看不出是哪一行引起的，当场停下反而好查。`mini-pi` 也会恢复终端再抛错退出，只是不写日志。这里有个容易漏的地方：画面多半是定时器触发的，在定时器里抛错，外面的 `finally` 接不到，终端就没有人恢复。要先把错误交回主流程，再抛出去。

## 第二个坑：滚出屏幕的行改不了

工具开始时写一行“运行中”，结束时改成“完成”。中间如果输出很多，这一行可能已经滚出屏幕。

光标上移，最多到屏幕第一行。屏幕高 6 行，内容 9 行，要改第 1 行，程序发“上移 8 行”，光标停在屏幕顶上：

```text
往上走 8 行再写
  回滚区：$ 测试：运行中 / 输出 1 / 输出 2
  屏幕：  $ 测试：完成 / 输出 4 / 输出 5 / 输出 6 / 输出 7 / >
```

要改的没改到，“输出 3”被盖掉了。

常见的办法有三种。

**发现够不着，就全部重画。** 清屏，连回滚区一起清掉，从头写一遍。画面是对的，代价随历史增长：

```text
100 行：5.5 KB
1000 行：56.5 KB
10000 行：575.1 KB
```

而且用户如果正往上翻着看旧内容，回滚区一清，看到哪儿就丢了。

**滚上去的就不再改。** 会变的内容只放在屏幕底部；已经说完、做完的一次写定，后面只追加，不再回头改。`mini-pi` 的界面这样安排：正在执行的工具显示在输入框上方，参数最多显示 200 个字符，结束后在对话末尾追加一行“✓ run_tests”。参数不截短的话，用工具写一个几百行的文件，光参数就能把会变的内容顶出屏幕。这样安排以后，只有改窗口大小时才全部重画。代价是滚上去的旧内容不能再展开、折叠。

**不用终端的回滚区。** 切到备用屏幕，也就是 vim、less 用的那块独立画面，历史放在自己的内存里，滚动、选中、搜索都自己做。

Pi 用了其中两种。它的常规模式是第一种，[变化的行在屏幕上方就全部重画](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-main-screen.ts#L544-L550)。从 1.0.0 起，[默认换成了第三种](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L1013)，叫全屏模式。

我用装好的 pi-tui 1.12.0 画了同样的 94 帧，再改一次第 1 行：

| | 94 帧流式输出 | 改已滚走的第 1 行 |
| --- | ---: | ---: |
| mini-pi | 11.5 KB | 2882 字节 |
| Pi 常规模式 | 12.8 KB | 3292 字节 |
| Pi 全屏模式 | **25.6 KB** | **22 字节** |

全屏模式平时反而多写一倍：终端不再替它滚动，回答每多一行，屏幕上每一行的内容都变了，全要重写。换来的是不管历史多长，一帧最多写一屏，再也不用重写全部历史。

代价不在这张表里。备用屏幕没有回滚区，鼠标滚动、拖动选中、双击选词、搜索，这些终端本来白送的功能，Pi 都要[自己实现](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-alt-screen.ts)，单是这一个文件就有 1800 多行。想要终端原来的手感，可以把设置里的 `tuiMode` 改成 `regular`。

## 光标为什么也要管

画完以后，光标会停在最后写过的地方。对只打英文的人这无所谓，对用中文输入法的人不行：候选框跟着光标走，光标停错了，候选框就会飘到屏幕另一头。

所以每一帧最后都要把光标移回输入框里该在的那一列，这一列同样要按显示宽度算。Pi 也有[移回光标的代码](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-main-screen.ts#L718-L754)，注释里写的用途就是输入法候选窗。

还有一件小事：工具输出里可能带着清屏、移动光标的控制序列，原样写到终端会毁掉整个画面。写之前先去掉，`mini-pi` 用的是 Node 自带的 `util.stripVTControlCharacters`。

输出这一半画稳了，输入框却还只是一行字。用户在模型说话时按下一个键，程序收到的是什么字节？下一课会看到，按一次方向键，也可能取消掉正在跑的任务。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/19-render.ts        # 全部在内存里的虚拟终端上跑，不动你的终端
node --test src/ui/ui.test.ts
```

和真 Pi 比较的那张表，需要另外装一份 pi-tui：

```bash
mkdir /tmp/pi-tui && cd /tmp/pi-tui && pnpm init && pnpm add @earendil-works/pi-tui@1.12.0
# 回到 examples/build-pi-agent
PI_TUI=/tmp/pi-tui/node_modules/@earendil-works/pi-tui/dist/index.js node lessons/19-render.ts
```

脚本里的虚拟终端只认识本课用到的几种控制序列。我另外用 xterm.js 6.0 对过：随机增删改 3600 帧，两边画面逐帧一致。没有在各家真实终端上逐个看过闪烁情况。限速那一项每次跑会差一两帧。

## 参考资料

- Pi 1.12.0，[`packages/tui/src/tui-main-screen.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-main-screen.ts#L351-L716)：常规模式的逐行比较和全部重画。
- Pi 1.12.0，[`packages/tui/src/tui-alt-screen.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/tui-alt-screen.ts#L1705-L1814)：全屏模式的一帧。
- Pi 1.12.0，[`packages/tui/src/utils.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/tui/src/utils.ts#L249-L390)：显示宽度。
- [Synchronized Output](https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md)：`?2026` 的含义和支持情况。
- [XTerm Control Sequences](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html)：本课用到的控制序列。
- kitty 0.45.0，[`kitty/screen.c`](https://github.com/kovidgoyal/kitty/blob/v0.45.0/kitty/screen.c#L715-L719)：写入一行时清掉相交的选区。
