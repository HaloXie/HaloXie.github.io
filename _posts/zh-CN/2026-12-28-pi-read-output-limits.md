---
title: "只给模型看前 200 行，它把旧值当成答案，说得还很肯定"
description: "读文件为什么同时限制行数和字节，截断以后那句提示怎么写模型才会接着读，以及什么时候该留开头、什么时候该留结尾"
date: 2026-12-28 08:45:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-read-output-limits
permalink: /learn/build-pi-agent/pi-read-output-limits/
categories: [AI]
tags: [ai-agent, pi, truncation]
image:
  path: /assets/img/pi-read-output-limits/cover.webp
  alt: "一只猫头鹰趴在长长的卷轴上，只读完露在桌面上的那一截，剩下的卷轴从桌边一直垂到地板"
toc: true
---

一份 701 行的配置，第 42 行写着 `upload.max_size = 20MB`，第 562 行又写了一次，这次是 `75MB`。文件第一行说明了规则：同一个键出现多次，最后一次生效。

我给模型一个 `read` 工具，每次最多返回 200 行，然后问它最后生效的值。有一次 Claude Haiku 5.5 这样回答：

> app.conf 中 upload.max_size 只出现一次，值为 20MB，因此最终生效的值是 20MB。

它读到的内容里，这个键确实只出现了一次。工具只给了前 200 行，却没有告诉它后面还有。

读文件要设上限，这一点没有争议。麻烦的是设了上限以后，模型怎么知道自己只看到了一部分。

## 只限行数，拦不住一行

最先想到的上限是行数，比如 2000 行。拿三种常见的文件试一下，看会有多少内容进入上下文：

| 文件 | 全文 | 只限 2000 行 | 再加 50 KB |
| --- | ---: | ---: | ---: |
| 普通源码，6000 行 | 179.5 KB | 58.4 KB | 50.0 KB |
| 压缩成一行的 JS | 1.0 MB | **1.0 MB** | 0 B |
| 接口日志，每行 2 KB | 1.7 MB | **1.7 MB** | 48.9 KB |

普通源码管得住。压缩过的 JS 只有一行，日志有 800 多行，行数都没超，1 MB 多的内容原样进了上下文。

所以 Pi 设了[两个上限](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/truncate.ts#L11-L12)：2000 行，或者 50 KB，先到哪个算哪个。`mini-pi` 照抄了这两个数。

为什么是字节，不是字符？我拿三种各 50 KB 的内容去问接口，看它算成多少 token：

| 50 KB 的内容 | 字符数 | gpt-5.4-mini | Claude Haiku 5.5 |
| --- | ---: | ---: | ---: |
| TypeScript 源码 | 45803 | 14422 | 21819 |
| 中文文章 | 25227 | 14085 | 21476 |
| 随机 base64 | 51200 | 35015 | 48648 |

中文的字符数只有源码的一半多一点，token 却几乎一样。上限要是按字符数定，同样 4 万多个字符，中文花的 token 差不多是源码的一倍；按字节定，两边就差不多。这不是必然的，换一种分词器就会变，但在这两个模型上，**字节比字符更接近真正的花费**。

base64 是例外，同样 50 KB 要多花一倍多。上限能兜住最坏情况，不能让每种内容花的 token 都一样多。

## 一句提示，从 3 次对变成 10 次

回到那份配置。上限不变，还是每次 200 行，只改截断以后附上的那句话，每组跑 10 次：

| 截断以后说什么 | gpt-5.4-mini 答对 | Claude Haiku 5.5 答对 |
| --- | ---: | ---: |
| 什么都不说 | 3/10 | 9/10 |
| `[内容已截断]` | 7/10 | 10/10 |
| `[显示第 1-200 行，共 701 行。接着读用 offset=201]` | **10/10** | **10/10** |

答错的 11 次全都是同一个错：把旧值 20MB 当成答案。同一天又跑了一遍，`gpt-5.4-mini` 是 4、8、10 次，先后没有变。

第三种写法比第二种多了两样东西：一共有多少行，下一步该填什么参数。“已截断”只说出了问题，模型还得自己想接下来怎么办，`gpt-5.4-mini` 有 3 次没有接着读，直接拿第一段里看到的 20MB 交了卷。给出 `offset=201`，它照抄就能继续。

调用次数没有因此变多。Haiku 在前两种提示下用了 5–7 次，第三种 3–5 次，因为它不用再试探文件有多长。

**截断本身不是问题。没告诉模型截到哪里、怎么接着读，它才会出错。**

Pi 的[提示](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/read.ts#L328-L352)也是这个写法，还多分了一种情况：模型自己传了 `limit`、文件后面还有内容时，它会说“还有 N 行”。模型主动只读 50 行，同样可能忘记后面还有。

`mini-pi` 里负责这句话的只有几行：

```ts
const end = start + cut.shownLines - 1;
if (end >= all.length) return { content: cut.content };
const why = cut.by === "bytes" ? `，到了 ${size(limits.maxBytes)} 上限` : "";
return { content: `${cut.content}\n\n[显示第 ${start}-${end} 行，共 ${all.length} 行${why}。接着读用 offset=${end + 1}]` };
```

## 第一行就超了怎么办

截断时只留整行。留下半行代码，模型可能真拿这半行去做替换。

可是压缩过的 JS 第一行就有 1 MB，一整行都放不下，上面那张表里它是 0 B。这时如果说“显示第 1-0 行，接着读用 offset=1”，模型照做，还是 0 行，就会一直转圈。

`offset` 按行走，走不进一行的中间，只能换个工具。真 Pi 和 `mini-pi` 读同一个文件，结尾分别是：

```text
真 Pi：  [Line 1 is 1.0MB, exceeds 50.0KB limit. Use bash: sed -n '1p' bundle.js | head -c 51200]
mini-pi：[第 1 行有 1.0 MB，超过一次 50.0 KB 的上限。用 bash 读其中一段：sed -n '1p' 'bundle.js' | head -c 51200]
```

提示里直接给出能跑的命令，和给出 `offset=201` 是同一个道理。

## 留开头，还是留结尾

命令的输出也要设上限，用的还是 2000 行和 50 KB。但留哪一头，要看内容。我造了两份日志，各自超过上限：

```text
测试日志：取头看不到真正的错误，取尾看得到
编译日志：取头看得到真正的错误，取尾看不到
```

测试日志前面是几千行 `ok`，失败的原因和汇总在最后。编译日志反过来，第一个错误才是根源，后面几千行都是它引起的。

没有哪一头永远正确。Pi 的选择是[读文件留开头](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/truncate.ts#L75-L82)，[命令输出留结尾](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/truncate.ts#L166-L172)。读文件留开头，`offset` 才能一段段往下接；命令输出留结尾，Pi 的注释写了理由：报错和最终结果通常在那里。

留错了也要有退路。文件本来就在磁盘上，可以再读；命令的输出如果扔掉，就只能重跑一遍，而有的命令不能重跑。所以截断命令输出时，Pi 和 `mini-pi` 都会把完整内容存成临时文件，把路径告诉模型。编译日志的第一个错误，就用 `read` 去那个文件的开头找。

## 省下的是上下文，不一定是内存

给模型的只有 50 KB，程序自己读了多少？拿一个 300 MB 的日志试：

| | 多用的内存 | 结尾的提示 |
| --- | ---: | --- |
| mini-pi | 814 MB | `[显示第 1-512 行，共 3000000 行，到了 50.0 KB 上限。接着读用 offset=513]` |
| 真 Pi 1.12.0 | 75 MB | `[Showing lines 1-512 of 3000001 (50.0KB limit). Use offset=513 to continue.]` |

`mini-pi` 用 `readFile` 把整个文件读进内存，再切出前 512 行。Pi 是[边读边数](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/read.ts#L141-L230)：要显示的行留下，其余的只数行数，读完就扔。

模型看到的东西一样，程序多占的内存差了十倍。我没有把 Pi 这种边读边数的写法搬过来，日常的源码文件用不上，代码里留了一行注释写明这个限制。如果你的 Agent 要读生产日志，这是第一个该换的地方。

两边的总行数还差 1：文件以换行结尾，Pi 把最后那个空串也算成一行。不影响接着往下读，只是核对行数时会觉得奇怪。

读有了，下一课来改。模型说“已修改”，文件却没有变，这种事比想象中常见。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/10-read-limits.ts            # 离线：两种上限、取头取尾
node --test src/tools/truncate.test.ts

# 和真 Pi 对比：先找个空目录装好它
mkdir -p /tmp/real-pi && (cd /tmp/real-pi && pnpm init && pnpm add --ignore-scripts @earendil-works/pi-coding-agent@1.12.0)
PI_DIR=/tmp/real-pi node lessons/10-read-limits.ts

# 三种提示、50 KB 是多少 token，最后的数字是每组次数
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/10-read-limits.ts 10
```

对比真 Pi 时会在临时目录造一个 300 MB 的文件，跑完删掉。模型都经过本地网关，数字来自 2026-12-28。提示那组只测了一份配置、一个问题，3 次和 10 次的差距可以信，9 次和 10 次不能当成差别。

代码在 `src/tools/read.ts` 和 `src/tools/truncate.ts`。

## 参考资料

- Pi 1.12.0，[`tools/truncate.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/truncate.ts)：两种上限、取头和取尾。
- Pi 1.12.0，[`tools/read.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/read.ts#L240-L243)：工具说明和截断提示。
