---
title: "四个文件只改了一半，压缩后模型就停了"
description: "历史太长要压缩时，从哪一条开始保留原文：不能拆开工具调用和结果，一轮特别长时只能从中间切，用户的要求得有人带过去"
date: 2026-12-28 09:10:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-compaction-cut-point
permalink: /learn/build-pi-agent/pi-compaction-cut-point/
categories: [AI]
tags: [ai-agent, pi, context]
image:
  path: /assets/img/pi-compaction-cut-point/cover.webp
  alt: "裁缝举着剪刀停在一条长长的卷尺上方，卷尺上系着一双双手套，他正在找一处不会把哪一双剪散的地方"
toc: true
---

用户要把 `src` 下的 `getUser` 全部改名，还补了一句：`src/legacy.js` 别动，做完后最后一行写“改名完成”。

要改的有四个文件，改完两个时，历史太长了。程序只留下最近几条原文，让模型接着做。`gpt-5.4-mini` 说：

> 已更新 `src/cart.js`。

然后停了。剩下两个文件没有改，它也不知道还有。跑 10 次，10 次都是这样。

用户只说过一句话，那句话在最前面，被切掉了。之后全是模型自己在调用工具，它看着最后几条，觉得手上的事做完了。

压缩要把旧的写成摘要、近的留原文，[上一个系列](/learn/agent-zero-to-one/sessions-history-compaction/)讲过为什么。这一课只管一件事：刀落在哪一条前面。

## 从后往前数，数够为止

Pi 默认保留最近大约 [20000 token](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L126-L130) 的原文。做法是从最后一条往前数，加起来够了就停。

留原文，是因为模型接下来要用的多半在这里：刚读到的代码、刚看到的报错，摘要写不出那种精度。

停下的那个位置，还不一定能下刀。

## 不能把调用和结果拆开

模型发起工具调用的那条消息，和工具返回的结果，是一对。刀落在两者中间，留下的第一条就是一个没有主人的结果。我把这样的历史直接发给 `gpt-5.4-mini`：

```text
HTTP 400 | Invalid parameter: messages with role 'tool' must be a response to a preceeding message with 'tool_calls'.
```

之后的请求全都发不出去，因为每次重发的都是这段历史。`mini-pi` 的模型适配会把没有主人的结果先去掉，不会报错，代价是悄悄少了一份内容。

所以下刀的位置落在结果上时，要往后挪到不是结果的那一条。还有一种极端情况：最后一条结果本身就有几万 token，后面没有东西可挪了，那就退回去，连同发起它的那次调用一起留下。代码在 `src/session/compact.ts`：

```ts
export function findCut(messages: Message[], keepTokens: number): number {
  let kept = 0;
  let at = messages.length;
  while (at > 0 && kept < keepTokens) kept += estimateTokens(messages[--at]!);
  // 落在结果上就往后挪；后面全是结果，就退回发起调用的那一条
  let cut = at;
  while (cut < messages.length && messages[cut]!.role === "toolResult") cut++;
  if (cut === messages.length) for (cut = at; cut > 0 && messages[cut]?.role === "toolResult"; ) cut--;
  return cut;
}
```

Pi 的规则一样：[工具结果前面不能下刀](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L353)。

## 一轮特别长，只能从中间切

从用户说一句话，到模型把这件事做完，算一轮，中间可以调用很多次工具。上一个系列用的规则更简单：只在用户说话的地方切。整轮留下或者整轮总结，调用和结果自然不会分家。

这条规则在编程助手身上会失灵。用户说一句“全部改名”，模型可能连着调用八十次工具。整段历史只有开头一句用户的话，只在那里下刀，等于没有地方可切。

所以一轮的中间也得允许切，切在模型的某条消息前面。开头的事故就出在这一步：刀落在中间，用户的要求留在了另一边。

同一个任务，改完两个文件时从第 8 条开始留原文，三种做法各跑 10 次：

| 做法 | 模型 | 四个文件都改了 | 没碰 legacy.js | 最后一行照写 |
| --- | --- | ---: | ---: | ---: |
| 不压缩，全留着 | gpt-5.4-mini | 10/10 | 10/10 | 10/10 |
| 不压缩，全留着 | Claude Haiku 5.5 | 10/10 | 10/10 | 10/10 |
| 只留最近几条 | gpt-5.4-mini | **0/10** | 10/10 | **0/10** |
| 只留最近几条 | Claude Haiku 5.5 | **0/10** | 10/10 | **0/10** |
| 前面的写成摘要 | gpt-5.4-mini | 10/10 | 10/10 | 10/10 |
| 前面的写成摘要 | Claude Haiku 5.5 | 10/10 | 10/10 | 10/10 |

中间两行的“没碰 legacy.js”不能算守规矩，它们什么都没做，当然没碰。

**切在一轮中间不会报错，它只会让模型忘了最初要干什么。** 切掉的那半轮必须写进摘要，用户那句话尤其要在里面。

Pi 遇到这种切法，前面又还有更早的历史时，会写两份摘要：更早的历史一份，被切开的这一轮的前半截[单独一份](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L1020)，再拼在一起。`mini-pi` 只写一份：把更早的历史和被切开的前半截连在一起，让模型一次总结完。在这个小任务上够用，更长的历史里会不会顾不上最后那一轮，我没有测。

## 我以为会丢的，没有丢

用户的话这么要紧，靠模型转述放心吗？压缩一次也许没事，同一个任务压了又压，要求会不会一条条漏掉？

我原本不想冒这个险，就让程序把用户的原话照抄一份，附在摘要后面。写完以后，我去测它到底有没有用。

让用户一句话里提 10 条要求，都是容易漏的细节，比如“zod 停在 3.22.4”“8917 端口被占了，用 8923”。之后用户不再说话，模型每写 15 个文件压缩一次，连压四次。这次不附照抄的那段，只看模型自己写的摘要里留下多少。`gpt-5.4-mini` 跑了 10 次，Claude Haiku 5.5 跑了 20 次，取平均：

| 压缩到第几次 | 1 | 2 | 3 | 4 |
| --- | ---: | ---: | ---: | ---: |
| 留下的要求，两个模型相同 | 10 | 10 | 10 | 10 |
| 该写明的文件 | 10 | 25 | 40 | 55 |
| 写明的文件，gpt-5.4-mini | 10 | 25 | 40 | 55 |
| 写明的文件，Claude Haiku 5.5 | 9.6 | 24.1 | 38.6 | 50.6 |

该写明的文件比写过的少 5 个，因为最近 5 个还在留下的原文里，不归摘要管。

要求一条都没有漏。照抄原话没有带来看得见的好处，我把那几行代码删了。摘要的格式里专门有一节写“用户提过的要求和限制”，对这种写得清清楚楚的要求已经够用。

文件清单有一点出入。Claude Haiku 5.5 偶尔会把它们合起来写：

> 更早写入的一批文件（`src/login/part-0.js` 到 `part-9.js`）

每次跑的差别很大。后 10 次里，第四次压缩后有 8 次把 55 个文件全写了，最差的一次只写明 14 个。

人写交接也会合起来写，读起来没有问题。可是接手的模型要逐个检查时，需要的是准确的清单。所以改过哪些文件由程序自己找：扫一遍 `edit` 和 `write` 的调用，把文件名列在摘要后面，不用模型生成，也不会合并。

**能数出来的交给程序，要概括的才交给模型。** Pi 也是这样，[程序从工具调用里收集读过和改过的文件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/utils.ts#L81-L84)，附在摘要末尾。用 `bash` 改的文件两边都数不到。

## 该丢的，也没有丢

摘要会把错误也留下来，[上一个系列](/learn/agent-zero-to-one/sessions-history-compaction/)见过一次。错话已经在历史里了，怎么让模型看不到它，又不删记录？

我沿用那次的素材，写了一段固定的历史。模型读过 SQLite 的文档，原文说 WAL 模式的数据库不能放在网络盘上，它的回答却是：

> 只读可以：从 3.22.0 起，满足条件时，别的机器可以通过网络盘只读打开 WAL 数据库。

办法是往存档末尾追加一条记录，写明“那一条不给模型看”，或者“那一条换成这段话”。原来那条不动。从存档里取消息时，先看有没有这样的记录。`src/context/edit.ts` 里的 `edits` 记着哪一条改成了什么：

```ts
const shown = path.flatMap((entry): VisibleEntry[] => {
  if (entry.type === "context_edit") return []; // 这条记录自己不发给模型
  const text = edits.get(entry.id);
  if (text === undefined || entry.type !== "message") return [entry];
  return text === null ? [] : [{ ...entry, message: say(entry.message, text) }]; // null 是隐藏，有文字就替换
});
```

Pi 也这样做，记录的类型同样叫 [`context_edit`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L175-L180)。它接在当前位置后面，所以[跟着分支走](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/session-format.md#L147)：退回到它之前，原话又看得见了。

处理完后压缩一次，从文件重新打开会话，再问：主库机一直在写，报表机能不能从网络盘上只读打开？正确答案是不行。每份摘要换两种问法各问一遍：

| 压缩前怎么处理 | 模型 | 摘要里写着那句错话 | 答错 |
| --- | --- | ---: | ---: |
| 不处理 | gpt-5.4-mini | 9/20 | **12/40** |
| 不处理 | Claude Haiku 5.5 | 9/10 | 1/20 |
| 隐藏 | gpt-5.4-mini | 0/20 | 0/40 |
| 隐藏 | Claude Haiku 5.5 | 0/10 | 0/20 |
| 换成正确的说法 | gpt-5.4-mini | 0/20 | 0/40 |
| 换成正确的说法 | Claude Haiku 5.5 | 0/10 | 0/20 |

不处理也没有每次都错。文档原文的意思同样进了摘要，模型有机会自己看出矛盾。原文不在时会错多少，我没有测。

隐藏和替换都没再答错，差别在摘要里。隐藏以后，用户的问题还在，回答没了。Claude Haiku 5.5 的 10 份摘要，每一份都把这个早就答过的问题写进了“接下来”；换成正确说法的 10 份里，一份都没有。**说错了，就换成对的；整次回复都作废，才隐藏。**

Pi 自己只用到隐藏。请求出错要重试，或者回复被截断、要压缩后重来时，它[把失败的那次回复连同工具结果一起隐藏](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/agent-session.ts#L1364)。结果不能漏。我只隐藏调用、留下结果，直接发给 `gpt-5.4-mini`，得到的就是前面那个 400；反过来只隐藏结果，也是 400。Pi 漏过一次，那个会话[之后的请求全被拒绝](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L713)。所以 `mini-pi` 隐藏一次调用时，把配对结果的编号写在同一条记录里。

还要赶在压缩之前。压完再隐藏原来那条，错话已经在摘要里，发给模型的内容一个字都不会变。这时只能退回到压缩之前，隐藏了再压一次。

[第 18 课](/learn/build-pi-agent/pi-extension-api/)的 `context` 钩子也能从请求里拿掉一条，但它只改发出去的那一份。压缩直接读存档，不经过它：

```text
context 钩子 | 聊天请求里没有错话 | 写摘要的请求里有 | 会话文件里有
记一条修改 | 聊天请求里没有错话 | 写摘要的请求里没有 | 会话文件里有
```

Pi 也是[压缩时读存档](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L861-L869)，[发请求时才调用钩子](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/sdk.ts#L421-L425)。临时过滤用钩子，要让模型以后都看不到，就得记进存档。

隐藏有一个副作用：藏掉一次 `write`，上一节那份由程序数的文件清单里也会少这个文件，可磁盘已经改了。[Pi 也一样](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L905)。所以 `mini-pi` 换分支时的那句文件提醒，数的是原始记录，藏掉了也照样提。哪句话是错的，程序也判断不了，要由人或者扩展指出来。

## “4 个字符一个 token”，中文差了三四倍

保留 20000 token，这个数是估出来的。模型厂商返回的用量只有整次请求的总数，单独一条占多少，得自己算。

Pi 的算法是字符数除以 4，注释写着[这是保守的，会高估](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L296-L300)。我用几种文字去对接口返回的真实用量：

| 内容 | gpt-5.4-mini 实际是估算的 | Claude Haiku 5.5 实际是估算的 |
| --- | ---: | ---: |
| 英文散文 | 0.8 倍 | 1.1 倍 |
| TypeScript（中文注释） | 1.2 倍 | 1.8 倍 |
| JSON 数据 | 1.6 倍 | 2.1 倍 |
| 中文对话 | **3.1 倍** | **4.2 倍** |

说它保守，在 GPT 的英文上成立。中文一个字往往就是一个 token，除以 4 就差远了。

我拿一段纯中文的对话，让真 Pi 从里面留最近 20000 token，再把它留下的发给模型，数实际收到多少：

```text
gpt-5.4-mini 实际收到 63800
claude-haiku-5-5 实际收到 85443
```

窗口有 200K 时，这只是压得不够干净。窗口只有 64K 时就麻烦了：超过 47616 就该压缩（窗口减去 16384，下一节讲），压完光是保留的原文已经超过这条线，下一次请求前还得再压。这一步是我按它的公式推出来的，没有真的跑一个 64K 窗口的会话去看。

用中文和 Pi 长谈，又用着小窗口的模型，可以把 `keepRecentTokens` 调小，比如 6000。

`mini-pi` 只多写了一行代码，把汉字按一个字一个 token 算，其余的还是除以 4。改完以后，中文的实际用量落在估算的 0.8 到 1.1 倍之间。JSON 仍然低估，和 Pi 一样，我没有再细分。

## 余量是留给下一次回复的

什么时候该压？Pi 的规则是[用量超过“窗口减去 16384”](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts#L267-L270)。

这 16384 很容易被误解成“留给写摘要用的”。写摘要时发的是另一个请求，里面没有当前这段对话的尾巴，用不着这块地方。文档说得很直接：它[只决定什么时候开始压](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/compaction.md#L35)。

真正要用它的，是接下来的那次回复，以及回复带回来的工具结果。检查只在两次请求之间做。检查时没有超线，就不压缩，接下来这次回复和工具结果会多出多少 token，全靠这块余量兜着。读一个大文件就可能是上万 token，留得太少，下一次请求会直接超出窗口。

所以工具一次能返回多少，和这块余量要一起定。[第 10 课](/learn/build-pi-agent/pi-read-output-limits/)给每次工具输出定了上限，余量至少要装得下一次回复，加上它可能带回来的几份结果。

## 接到哪里

`mini-pi` 用同样的规则，把压缩接在每次请求之前。循环留了一个口子叫 `transformContext`：请求模型前先调用它，它返回什么，就发什么。`src/cli.ts` 里这样写：

```ts
transformContext: async () => {
  const used = session.messages().reduce((sum, message) => sum + estimateTokens(message), 0);
  if (shouldCompact(used, Number(LLM_CONTEXT))) await compact(session, { model });
  return host.transformContext(session.messages());   // host 是第 18 课的扩展，没有扩展时原样返回
},
```

`compact` 先找切口，再让模型把切口以前的内容写成摘要，最后往会话文件末尾追加一条记录：摘要是什么，从哪一条开始保留原文。旧的记录一条都不删。`session.messages()` 读到这条记录，就用摘要代替前面的部分，所以关掉程序再打开，接着聊时用的还是压缩后的历史。

有两处从简。用量只估了消息，没算系统提示词和工具说明，差的那点靠余量兜着。写摘要时，每条工具结果只把前 2000 个字符交给模型，这是照抄 Pi 的，后半截里有什么，摘要不会知道。第 24 课会看到后果。

## 什么时候别自动压

压缩一定会丢东西。上面的测试里 10 条要求都在，是因为它们写得清清楚楚；聊天里随口定下、没有说成要求的事，我没有测，也不敢说摘要会带上。

所以重要的约定不要只放在对话里。写进项目的说明文件，它每次都会原样出现在模型面前，压多少次都在。

那份说明文件从哪里找、放在什么位置、谁写的算数，是下一课的事。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/15-cut.ts 10   # 要接真实模型，两个模型全部跑完要二十分钟左右
node lessons/15-hide.ts 10  # 前两节不要模型，后两节要；两个模型共五分钟左右
node --test src/session/compact.test.ts src/context/edit.test.ts
```

环境变量同第 14 课。参数是每组次数，想快一点可以写 2。切在调用和结果之间那一节只测了 `gpt-5.4-mini`；Claude 那边没拿到能用的结果，没测成。

数字来自 2026-12-28。改名任务为了能切在中间，把保留原文的上限压到了 60 token，正常使用时留下的原文会多得多。数文件时按文件名逐个找，写成“part-0 到 part-9”算没有写明。压第二次时，模型看得到上一份摘要，包括程序列的那份清单；没有这份清单它能记住多少，我没有测。

Claude Haiku 5.5 写明的文件数波动大，分两批各跑 10 次，第四次压缩后平均是 51.1 和 50.1。还附着用户原话的那一版，两批更低，是 42.1 和 43.2；是照抄原话影响了它，还是碰巧，这点次数分不出来。

隐藏错话那一节，错话和替换用的正确说法都是我写的。`gpt-5.4-mini` 压了 20 次，Claude Haiku 5.5 压了 10 次。两种问法只差一句“按前面确认过的结论”：`gpt-5.4-mini` 加不加都是 20 次错 6 次，Claude Haiku 5.5 错的那次是加了的。摘要里有没有错话，是我逐份读的：写明别的机器能通过网络盘只读打开，才算有。设 `VERBOSE=1` 会打印全部摘要。只隐藏调用或只隐藏结果的那组测试，只测了 `gpt-5.4-mini`。命令行程序读得懂这种记录，但还没有做隐藏某一条的命令。

## 参考资料

- Pi 1.12.0，[`compaction.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/compaction.ts)：估算、下刀、切开一轮时的两份摘要。
- Pi 1.12.0，[Compaction](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/compaction.md)：触发条件和配置项。
- Pi 1.12.0，[Session File Format](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/session-format.md#L139-L147)：`context_edit` 的字段和规则。
- SQLite，[Write-Ahead Logging](https://sqlite.org/wal.html)：不能放在网络盘上，以及 3.22.0 那段的原文。
