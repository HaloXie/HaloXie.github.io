---
title: "只坏了半行，25 条对话重新打开只剩 4 条"
description: "把会话存成一行一条的文件，每条记住自己接在谁后面；再把写到一半的那半行处理好，否则它会带走前面的全部历史"
date: 2026-12-28 09:00:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-session-tree
permalink: /learn/build-pi-agent/pi-session-tree/
categories: [AI]
tags: [ai-agent, pi, session]
image:
  path: /assets/img/pi-session-tree/cover.webp
  alt: "一串用绳子首尾相连的灯笼挂在夜晚的巷子里，中间一只的绳扣断了，它前面的灯笼全都飘走，只剩末尾四只还亮着"
toc: true
---

我和 Agent 聊了 20 条，写第 21 条时磁盘满了，只写进去半行。腾出空间，接着又聊了 5 条，一切正常。

第二天重新打开，模型只记得最后 4 条。

前面 20 条都还在文件里，一个字没坏，程序却找不到它们了。我先在自己写的存档里撞上这个问题，后来发现 Pi 1.12.0 在同样的情况下，结果也是 4 条。

这一课写会话的存档。格式很简单，难的是这半行。

## 存成一个数组，先天就吃亏

消息本来就是一个数组，最省事的存法是每次都整个写回去：

```ts
fs.writeFileSync(file, JSON.stringify(messages));
```

它有两个毛病。先看贵不贵。聊 200 条、每条 2KB：

```text
整个数组重写：39.8 MB；一行一条追加：0.4 MB
```

内容只有 0.4 MB，却往磁盘写了 39.8 MB。每来一条，前面所有条都要重写一遍，写到第 200 条，加起来就有这么多。

再看安不安全。重写的第一步是把旧文件清空。先在存档里放好 2000 条，再让子进程不停地存，随机挑个时刻 `kill -9`。两种存法各试 40 次：

```text
整个数组重写：读不回原来 2000 条的 3/40
一行一条追加：读不回原来 2000 条的 0/40，末尾留下半行的 0/40
```

那 3 次正好杀在写的中途，JSON 缺了尾巴，整个文件都解析不了，2000 条全没了。先写临时文件再改名，能避开这一条，但省不掉那 39.8 MB。

所以 Pi 用 **JSONL**：每行一条 JSON，只在末尾追加，已经写下的不再碰。

## 每条记住自己接在谁后面

存的不只是消息，外面还包了一层。下面是 `mini-pi` 刚发出第一句话时的整个文件：

```json
{"type":"session","version":1,"id":"f22d9d4a-48d3-4e0f-a67c-32b41e336b43","timestamp":"2026-12-28T06:58:09.462Z","cwd":"/demo"}
{"type":"message","message":{"role":"user","content":"把登录改成验证码"},"id":"4d64cc4b","parentId":null,"timestamp":"2026-12-28T06:58:09.462Z"}
```

第一行是文件头。之后每条都有自己的 `id`，还有一个 `parentId`，写着它接在哪一条后面。

文件本来就有先后顺序，为什么还要多记一个？因为用户会反悔。聊到第 10 条，想回到第 4 条换个说法重来，新的一条要接在第 4 条后面，而它在文件里只能排第 11 行。**文件里的先后是写入的顺序，`parentId` 才是对话的顺序。** 有了它，一个只能追加的文件就能存下一棵树，下一课会用到。

要发给模型时，从当前位置顺着 `parentId` 往上走，走到头，再倒过来：

```ts
path(to: string | null = this.#leaf): Entry[] {
  const path: Entry[] = [];
  for (let at = to; at !== null; ) {
    const entry = this.#byId.get(at);
    if (!entry) break;
    path.push(entry);
    at = entry.parentId;
  }
  return path.reverse();
}
```

留意那个 `if (!entry) break`。开头丢掉的 20 条，就是在这里丢的。

## 半行怎么带走前面 20 条

读文件时，解析不了的行就跳过。听上去很稳妥：坏了半行，丢一条而已。

问题出在下一次写。半行的末尾没有换行符，第 22 条直接接在它后面，两条挤成一行，一起作废：

```text
第 20 行  {"id":"t20","parentId":"t19",…}
第 21 行  {"id":"t21","parentId":"t20","mess{"id":"t22","parentId":"t20",…}   ← 解析不了
第 22 行  {"id":"t23","parentId":"t22",…}                                  ← 上级是 t22，找不到
```

第 23 条的上级是第 22 条，第 22 条没了，往上走到这里就断了。剩下的只有 23、24、25、26 这 4 条。

如果存的是不带 `parentId` 的流水账，同样的事故只会丢两条。**历史是从最后一条顺着 `parentId` 往回找的，中间坏一条，它前面的就全都找不到。** 能随时回头改道，代价就是坏一行会连累前面整串，这笔账要在写入时补回来。

## 两个地方都要补

**打开时**，发现文件不是以换行结尾，就补一个：

```ts
if (!text.endsWith("\n")) appendFileSync(file, "\n");
```

那半行仍然作废，但它自己待在一行里，不再连累后面的。

**写失败时**，进程没有退出，会接着写下一条，中间不经过“打开”。所以还要在出错的当场，把文件退回原来的长度：

```ts
const size = statSync(this.file).size;
try {
  appendFileSync(this.file, line);
} catch (error) {
  // 磁盘满时可能已经写进去半行，退回原来的长度
  truncateSync(this.file, size);
  throw error;
}
// 写成功了才算数，否则后面的条目会指向一个文件里没有的上级
this.#remember(entry);
```

最后一行的位置也要紧。如果先记进内存再写文件，写失败以后，下一条的上级就是一个文件里从来没有过的编号，结局一样。

三种实现都先聊 20 条，第 21 条写到一半报错。接下来分两种情况：先重启再聊 5 条，或者不重启直接聊 5 条。最后重新打开，看能读回几条：

| 实现 | 报错后先重启，再接着聊 | 报错后不重启，接着聊 |
| --- | ---: | ---: |
| 只会追加和跳过坏行 | 4 条 | 4 条 |
| Pi 1.12.0 | 25 条 | **4 条** |
| mini-pi | 25 条 | 25 条 |

正确答案是 25，第 21 条本来就没存成。

## Pi 补了一半

Pi 在 [0.84.4](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L1444) 修过“文件末尾缺换行时，恢复会话会弄坏下一条”，修法就是[打开时补换行](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L673)。写失败时，Pi 也会[把内存退回去](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1222-L1243)，注释写得很明白：没写进文件的条目，不能当后面条目的上级。

漏掉的是文件里已经写进去的那半行。

表里的“写到一半报错”是我用代码模拟的，怕它和真实情况不符，又建了一个 3 MB 的小磁盘，真的写满再腾空。Pi 1.12.0 的结果：

```text
第 21 条: ENOSPC
文件从 3558 变成 44976 字节；以换行结尾: false
内存里: 25 重新打开: 4
```

最麻烦的是最后一行：当时内存里 25 条都在，用起来毫无异样，要到下次打开才会发现。

这种情况很少见，得恰好写满，又没有重启。但真有人碰上过：[有个用户](https://github.com/earendil-works/pi/issues/13408)的磁盘满了一次，两个会话都坏了。恢复以后，连 `read`、`bash` 这些自带工具都不见了，因为记着“有哪些工具”的那条消息，也在断掉的历史里。

更早的[一份报告](https://github.com/earendil-works/pi/issues/12386)附了复现脚本，Pi 的维护者看过，标成了“不处理”。所以到 1.12.0，这个口子还在。

好在内容没有丢：打开那个 `.jsonl`，在半行后面敲一个回车，两条就分开了，历史会重新接上。

## 第一句话要不要马上存

还有一个小决定：文件什么时候建？

一打开就建，那么每次误开、每次看一眼就退，都会留下一个空会话。Pi 以前等到模型给出第一条回答才建，这也有问题：第一次请求要是卡住了，用户等不及关掉，刚写好的一大段要求就没了。[0.99.0 起](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L1150)，它改成[用户发出第一句话就建](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1190-L1200)。

`mini-pi` 照做：打开之后没有文件，发出第一句就有两行。

## 它不保证什么

写入函数返回，只说明内容交给了操作系统。进程被杀不会丢，整台机器断电仍然可能丢最后几条。要防断电，得每次再调用 `fsync` 强制落盘，代价是每条都要等磁盘。Pi 写会话文件时没有这一步，`mini-pi` 也没有。对聊天记录来说，丢最后一两条可以接受，坏掉整个会话不行。

两个进程同时打开同一个会话，这里也没有防。它们会各写各的，互相不知道，两段对话会混进同一个文件。

只有一个进程时，文件里已经是一棵树的结构，可到现在为止，它只有一根枝。下一课回到过去，长出第二根。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/13-session.ts   # 约半分钟，会起 80 个子进程再杀掉
node --test "src/session/*.test.ts"
```

想把真 Pi 一起跑，先在别处 `pnpm add --ignore-scripts @earendil-works/pi-coding-agent@1.12.0`，再把 `PI_PACKAGE` 设成它的安装目录，也就是 `node_modules/@earendil-works/pi-coding-agent`。

`kill -9` 那组受时机影响，我前后跑了三遍，数组重写坏了 2 到 3 次，追加一直是 0。小磁盘那次是单独做的，不在脚本里。

## 参考资料

- Pi 1.12.0，[`session-manager.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts)：打开、追加、顺着上级找路径。
- Pi 1.12.0，[Session File Format](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/session-format.md)：每种条目的字段。
- Pi，[`CHANGELOG.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md)：0.84.4 补换行，0.99.0 改为第一句话就建文件。
- Pi 的问题记录 [#12386](https://github.com/earendil-works/pi/issues/12386)、[#13408](https://github.com/earendil-works/pi/issues/13408)：写满后同一进程接着写，历史会断开。
