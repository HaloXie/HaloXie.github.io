---
title: "十次都说改好了，文件只对了一次"
description: "精确替换为什么要在找不到和找到多处时报错，引号写错了要不要放宽，以及并行修改同一个文件怎样悄悄丢掉改动"
date: 2026-12-28 08:50:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-exact-edit
permalink: /learn/build-pi-agent/pi-exact-edit/
categories: [AI]
tags: [ai-agent, pi, file-editing]
image:
  path: /assets/img/pi-exact-edit/cover.webp
  alt: "三只松鼠同时给一块木牌刷漆，各自拿着原来的样板，最后一只刷完时盖掉了前两只的颜色"
toc: true
---

让模型在一个文件里改三处。工具每次改一处，模型就在一条回复里一口气发了三个调用。Claude Haiku 5.5 跑了 10 次，每次都正常结束，说改好了。

打开文件看：对的只有 1 次。

三个调用，工具都返回了成功，一次报错都没有。

## 先写一个最短的版本

模型改文件，最常见的办法是给出两段文字：`oldText` 是原文，`newText` 是要换成的样子。一行就能写完：

```ts
await writeFile(file, (await readFile(file, "utf8")).replace(oldText, newText));
return { content: `已修改 ${path}` };
```

它有四种坏法，每一种都会告诉模型“已修改”：

```text
找不到           已修改 f → "const port = 80;\n"                          原样没动
有两处           已修改 f → "timeout: 60\nretry: 3\ntimeout: 30\n"         改了第一处，要改的也许是第二处
CRLF             已修改 f → "if (ok) {\r\n  run();\r\n}\r\n"               原样没动
新文本里有 $&    已修改 f → "price = 'cost'\n"                             本该写进 $&，写进了原文
```

第三种要解释一下。Windows 上的文件常用 `\r\n` 换行，模型给的 `oldText` 里是 `\n`，跨行的内容就永远对不上。第四种是 JavaScript 自己的规矩：`replace` 的新文本里，`$&` 表示“刚才匹配到的内容”。改 shell 脚本或正则时会碰上。

`mini-pi` 的规矩是：`oldText` 必须正好出现一次，否则一个字节都不动，并且说清楚为什么。

```text
f 里没有找到 oldText，文件没有改动。它要和原文一字不差，包括缩进和换行；先用 read 看一遍现在的内容
oldText 在 f 里出现了 2 次，文件没有改动。多带几行上下文，让它只对应一处
```

换行符单独处理：查找时把 `\r\n` 当成 `\n`，写回去时，用那一行原来的换行符。

## 差一个引号，要不要放过

还有一种找不到：原文是弯引号 `“保存”`，模型写成了直引号 `"保存"`。人看着一样，程序看着不一样。

Pi 会放宽条件，再找一次。它把两边都[规整一遍](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/edit-diff.ts#L70-L98)：弯引号换成直引号，各种破折号换成 `-`，特殊空格换成普通空格，再做一次 NFKC。NFKC 是 Unicode 定的一套规则，把长得像、意思相同的字符换成同一个，比如全角逗号换成半角逗号。

规整以后找到了，写回去的又是什么？拿真 Pi 1.12.0 试，每行只让它改一个词，`oldText` 里的引号故意写成直的：

```text
原文   提示：“保存”成功，请继续（可关闭）。
改后   提示:"已保存"成功,请继续(可关闭)。

原文   // ① 点“启动”，耗时 ½ 秒 ™
改后   // 1 点"开始",耗时 1⁄2 秒 TM
```

第一行只要求把“保存”改成“已保存”，冒号、逗号、括号却全变成了半角。第二行只要求把“启动”改成“开始”，`①` 变成了 `1`，`½` 变成了 `1⁄2`，`™` 变成了 `TM`。工具的回复是 `Successfully replaced 1 block(s)`，没有提这件事。

原因在写回的那一步。替换是在规整后的文字上做的，凡是改到的行，就[整行用规整后的版本写回](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/edit-diff.ts#L166-L214)。英文代码里几乎看不出来，中文标点一行里就有好几个。

`mini-pi` 也会放宽，但只用规整后的文字来**找位置**。做法是给每个字符记下它在原文里的下标，找到以后回到原文去切：

```ts
const start = at[i]!;
// 从换行开始的 oldText，命中的是 \r\n 里的 \n，要把前面的 \r 一起切走
hits.push({ start: original.startsWith("\r\n", start - 1) ? start - 1 : start, end: at[i + needle.length - 1]! + 1 });
```

`startsWith` 那个判断是后来补的。`oldText` 从换行开始时，起点会落在 `\r\n` 的中间，第一版把 `\r` 留在了外面，写回去就成了 `\r\r\n`。

切口外面的内容直接从原文复制，一个字节都不会变。结果里还会多说一句：第几处是忽略引号、破折号、空格的写法差别以后才找到的，请读一遍确认。

**放宽可以用来找，不能用来写。**

真 Pi 的这个做法还有一个少见的后果：判断“出现了几次”时，它[总是在规整后的文字里数](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/edit-diff.ts#L290-L294)。文件里同时有 `"a"` 和 `“a”` 时，`oldText` 明明只和其中一处一字不差，也会被拒绝，说找到了 2 处。拒绝不会改坏文件，多带几行上下文就能过去。

## 真模型会不会写错引号

放宽到底用不用得上？我准备了四种容易抄错的文件：中文弯引号、英文弯引号、行尾有两个空格、CRLF 加 Tab，每种让模型各改 10 次。

| | 替换处数 | 一字不差 | 靠放宽才找到 | 没找到或出错 |
| --- | ---: | ---: | ---: | ---: |
| gpt-5.4-mini | 58 | 58 | 0 | 0 |
| Claude Haiku 5.5 | 62 | 60 | 0 | 2 |

120 处里，放宽一次都没有用上。

这不能说明它没用。测试用的文件都很短，模型刚读完就改；对话长了，或者换一个更小的模型，抄错的机会会多。但它说明，**这段最复杂、最容易惹祸的代码，在这组测试里一次都没有运行**。很少运行的代码出了问题，也就很难发现，上面那行被改掉的标点就是这样。

## 三个修改，剩下最后一个

回到开头。三个调用都没有报错，改动去哪了？

[第 08 课](/learn/build-pi-agent/pi-parallel-tool-order/)的执行器会并行跑同一条回复里的工具。改一次文件要三步：读出来、替换、写回去。两个调用撞在一起，就成了这样：

```text
A 读到原文
B 读到原文
A 写回：原文 + A 的改动
B 写回：原文 + B 的改动      ← A 的改动没了
```

B 手里的原文是旧的，写回去就盖掉了 A。两个调用各自都做成了，所以谁也不会报错。

不用模型，直接让两个修改并行跑 200 轮：

```text
不排队：200 轮丢了改动，工具报错 0 次
排队：0 轮丢了改动，工具报错 0 次
```

它不是偶尔发生，是几乎每一次都发生。机器忙的时候我又跑过一遍，200 轮里丢了 198 轮。

修法是给每个文件排一条队，后来的等前面的读完、改完、写完再开始。不同的文件互不相干，照样并行：

```ts
export function inFileOrder<T>(path: string, run: () => Promise<T>): Promise<T> {
  const key = realOf(resolve(path));
  const result = (tails.get(key) ?? Promise.resolve()).then(run);
  // 前一个失败了，后面的照样轮到
  const tail = result.catch(() => {});
  tails.set(key, tail);
  void tail.then(() => tails.get(key) === tail && tails.delete(key));
  return result;
}
```

有三处容易写错。

第一，**读也要放进队里**。只让写排队，两边读到的还是同一份旧原文，照样会丢。

第二，排队要认文件，不认路径。`a.ts` 和指向它的软链接是同一个文件，得先找到真实路径再排。Pi 用的是[异步的 `realpath`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/file-mutation-queue.ts#L20-L31)，于是多出一个问题：先来的调用可能后查完路径，顺序就乱了。它为此[又加了一条队](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/file-mutation-queue.ts#L49-L75)，专门保证登记的顺序。`mini-pi` 用同步的 `realpathSync`，不需要第二条队，代价是查路径的那一下会卡住主线程，不过在本地磁盘上感觉不到。

第三，写新文件的 `write` 也要进同一条队，否则它和 `edit` 还会互相盖掉。

## 换个参数，就不用抢了

排队能防住丢改动。还有另一条路：让模型一次说完。

Pi 的 `edit` 收的不是一对 `oldText`、`newText`，而是[一个数组](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/edit.ts#L19-L39)。同一个文件的几处改动放在一次调用里，每一处都按修改前的原文去找，彼此不能重叠。有一处不对，整批都不写。

同一个“改三处”的任务，三种做法各跑 10 次：

| | gpt-5.4-mini 改对 | Claude Haiku 5.5 改对 | 一条回复里发多个 `edit` |
| --- | ---: | ---: | ---: |
| 一次改一处，不排队 | 9/10 | **1/10** | 1 次 / 9 次 |
| 一次改一处，排队 | 10/10 | 10/10 | 1 次 / 9 次 |
| 一次改多处，排队 | 10/10 | 10/10 | 0 次 / 0 次 |

两列差这么多，是因为 gpt-5.4-mini 习惯改一处、等结果、再改下一处，10 次里只有 1 次同时发。那一次就丢了。

换成数组以后，两个模型都不再同时发多个调用。**改了工具的参数，模型的习惯就跟着变了。** 只在说明里写一句“请不要并行修改同一个文件”有没有用，我没有测。

队列还是要留着。数组管不住模型，它只是让撞车变少；真撞上时，靠的是队列。

读和改都有了，还差跑命令。下一课从一个简单的问题开始：命令超时，你把它杀掉了，它真的死了吗？

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/11-exact-edit.ts            # 离线：四种坏法、并行丢改动
node --test src/tools/edit.test.ts

# 和真 Pi 比放宽匹配，目录的准备见第 10 课
PI_DIR=/tmp/real-pi node lessons/11-exact-edit.ts

# 真模型：oldText 抄得准不准、改三处，最后的数字是每组次数
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/11-exact-edit.ts 10
```

模型都经过本地网关，数字来自 2026-12-28。“不排队”那一组是实验脚本里另写的一版，`src/tools/edit.ts` 里一直带着队列。

## 参考资料

- Pi 1.12.0，[`tools/edit-diff.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/edit-diff.ts)：查找、放宽和写回。
- Pi 1.12.0，[`tools/file-mutation-queue.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/file-mutation-queue.ts)：按文件排队。
- MDN，[String.prototype.replace()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/replace#specifying_a_string_as_the_replacement)：新文本里 `$&` 等写法的含义。
