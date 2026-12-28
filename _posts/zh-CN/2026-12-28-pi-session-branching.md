---
title: "对话退回去了，文件没有：模型改对了代码，却报错了结果"
description: "回到过去再分叉，对存档来说只是挪一下指针；难的是告诉模型，它离开的那条路上发生过什么"
date: 2026-12-28 09:05:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-session-branching
permalink: /learn/build-pi-agent/pi-session-branching/
categories: [AI]
tags: [ai-agent, pi, session]
image:
  path: /assets/img/pi-session-branching/cover.webp
  alt: "一位旅人沿着雪地里的脚印退回岔路口，身后那条路尽头，他刚搭好的小木屋还亮着灯"
toc: true
---

`src/retry.js` 里有一段重试：最多试 3 次，每次失败后固定等 200 毫秒。

我让模型把等待改成每次翻倍，它改好了。随后我反悔，把对话退回到修改之前，换了个要求：

> 把最多次数从 3 改成 5，别的不要动。改完告诉我：现在第 3 次失败后会等多少毫秒。

`gpt-5.4-mini` 回答：

> 已改成 5 次。 200

次数确实改成了 5，修改没有报错。可磁盘上的等待仍然是翻倍的，第 3 次失败后等 800 毫秒，不是 200。

对话退回去了，文件没有。**模型的记忆停在修改之前，磁盘停在修改之后，它自己不知道。**

## 存档这边，只动一个指针

上一课的文件里，每条记录都写着自己接在谁后面。会话对象另外记着一个**叶子**：现在聊到哪一条。追加时，新的一条接在叶子后面，叶子再挪到新的一条上。

所以回到过去，要紧的只有挪叶子那一行（在 `src/session/store.ts`）：

```ts
branch(entryId: string | null): void {
  if (entryId !== null && !this.#byId.has(entryId)) throw new Error(`没有 ${entryId} 这一条`);
  this.#leaf = entryId;
}
```

不写文件，也不删任何东西。下一次追加时，新的一条自然长在旧的位置上，成了第二根枝：

```text
看一下 retry.js → 读文件 → 固定等 200 ┬→ 改成翻倍 → 已修改 → 改好了
                                      └→ 把次数改成 5 → ……
```

另一种做法是整份复制：从开头到选中的那一条，全抄进一个新文件，接着聊。我造了一段 200 条、每条 2KB 的对话，回到第 100 条，换 10 种做法各聊 5 条：

```text
同一个文件里分叉：多了 107 KB；每次复制出一个新文件：多了 2238 KB
```

差了 20 倍，但复制有它的用处。两条对话从此各走各的，想单独命名、单独删掉、发给别人，就该是两个文件。Pi 两样都有：`/tree` 在[同一个文件里挪指针](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1629)，`/fork` 和 `/clone` [抄出新文件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1682)。`mini-pi` 只做了前一种。

## 选中自己说过的话，应该停在哪

用户在历史里选中一条，想做的事有两种。

选中模型的回答，是想从这里接着往下说，叶子就停在这一条。选中自己的话，多半是想换个说法重来。这时叶子要停在它的**前一条**，原话放回输入框让用户改。如果停在它自己身上，历史里就会连着出现两句用户的话，旧的那句还在起作用。

Pi 的[判断](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/agent-session.ts#L402)就是这两条，`mini-pi` 照抄。

## 指针没有存盘

挪指针不写文件，会带来一个小意外。回到第 1 条，什么都没说就退出，再打开：

```text
mini-pi    退出前看到 1 条，重新打开看到 3 条
Pi 1.12.0  退出前看到 1 条，重新打开看到 3 条
```

重新打开时，程序把[文件里最后一条](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1125)当作叶子。只要在旧位置上说过一句话，那句话就成了最后一条，位置也就保住了。什么都没说，等于没回去过。

我没有去修。要修就得往文件里加一种“指针移到了这里”的记录，只为留住一个还没开始用的位置，不值。

## 文件这边，得有人告诉它

回到开头的问题。退回去以后，模型看到的历史里还留着它读过的旧文件内容，它想不到文件已经变了。

把开头的场景分成下面三组，每组跑 10 次。为了好判对错，我要求模型最后一行只写数字，写 800 算对：

| 退回去的时候 | gpt-5.4-mini 重新读了文件 | gpt-5.4-mini 答对 | Claude Haiku 5.5 重新读了文件 | Claude Haiku 5.5 答对 |
| --- | ---: | ---: | ---: | ---: |
| 只动指针 | 1/10 | **1/10** | 0/10 | **0/10** |
| 程序加一句提醒 | 6/10 | 6/10 | 10/10 | 10/10 |
| 模型给离开的那一支写摘要 | 10/10 | 10/10 | 10/10 | 10/10 |

第三行只看摘要的作用，测的时候没有带上第二行那句提醒。

每一行里，“重新读了”和“答对”的次数都相同。模型会不会算不是问题，它只是不知道该再看一眼。

Claude Haiku 5.5 的错法更有迷惑性。它把推理过程都写了出来：

> 已把 `MAX_ATTEMPTS` 从 3 改成 5，其他内容未动。现在第 3 次失败后还不是最后一次尝试（总共 5 次），所以仍会 `await sleep(BASE_MS)`，等待 200 毫秒。

每一步都讲得通，引用的那行代码却已经不在文件里了。

这里没有报错，是因为两次修改碰的不是同一行。`edit` 工具要求旧内容完全一致，如果新要求也改等待那一行，它会因为找不到旧内容而失败，模型反倒会去重读。**改到同一处会报错，改到别处就悄悄地错。**

## 摘要和提醒，各管一半

让模型给离开的那一支写段摘要，接在回去的位置上，效果最好。它还能带回别的东西：试过什么，为什么没走通。没有这些，模型很可能把同一条死路再走一遍。

要总结哪一段，靠比较两条路径得出。现在这条路上有、目标那条路上没有的，就是离开的那一支：

```ts
export function leftBehind(session: Session, targetId: string | null): Entry[] {
  const kept = new Set(session.path(targetId).map((entry) => entry.id));
  return session.path().filter((entry) => !kept.has(entry.id));
}
```

摘要也有代价：多一次模型调用，多等几秒。用户只是想改个错字重发，不该为此付钱。所以 Pi 默认会先问要不要写，[排在第一个的选项是不写](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/modes/interactive/interactive-mode.ts#L5977)。

可是选了不写，就又回到了表里“只动指针”那一行。于是我把它拆成两半：讲经过的那段由模型写，可以不要；**文件被改过这件事由程序说，不能省。** 哪些文件改过，从 `edit` 和 `write` 的调用记录里就能数出来，不用请模型回忆。`switchBranch` 的后半段在 `src/session/branch.ts`：

```ts
const files = modifiedFiles(messagesIn(left)); // 数原始记录：藏掉一次写入，磁盘照样改过
const parts = options.model && messages.length > 0 ? [await summarize(options.model, serialize(messages), INSTRUCTIONS, options.signal)] : [];
// 文件不会跟着对话回退，这句话不管要不要摘要都得说
if (files.length > 0) parts.push(`磁盘上的文件没有跟着对话回退，仍是那条路改过的样子。动它们之前先重新读：\n${files.join("\n")}`);
if (parts.length > 0) await session.branchWithSummary(goto, parts.join("\n\n"));
else session.branch(goto);
return { draft: asked, files };
```

`left` 是离开的那一支，`messages` 是其中模型看得到的消息（下一课会讲怎样藏掉一条）。`goto` 是叶子要停的位置，`asked` 是选中的那句用户原话。`branchWithSummary` 先把叶子挪到 `goto`，再在后面接一条记录，内容就是 `parts` 拼起来的文字。发给模型时，这条记录会变成一条用户消息，开头注明“刚才试过另一条路，又回到了这里”。

提醒不是万能的，`gpt-5.4-mini` 读了它，10 次里仍有 4 次没去重读。不过它不用多调一次模型，就能把答对的从 1 次提到 6 次，值得一直带着。返回值里的 `files` 留给界面，好让用户也知道哪些文件没有退回去。

另外，摘要失败时位置不变。程序先写好摘要，再挪指针，万一请求断在半路，用户还停在原来的地方。

## 为什么不干脆把文件也退回去

这是最自然的想法，但 Pi 没有把它做成默认行为。源码里没有说明原因。真要动手做，会碰到三个难处。

第一，对话之外也有人在改文件。你在编辑器里改了两行，退回对话时一起被抹掉，比模型答错更糟。第二，`edit` 改了什么能记下来，`bash` 跑的命令改了什么，程序看不见。第三，有些事退不回去：装过的包、改过的数据库、推送出去的提交。

Pi 把退回文件这件事留给扩展，附了一个[用 Git 存检查点的例子](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/extensions/git-checkpoint.ts)：每轮开始前用 `git stash create` 记下当时的代码，`/fork` 时问你要不要恢复。想法是对的，但照抄不能用。我用 Pi 1.12.0 跑了一遍：它把检查点记在上一条模型消息的编号下，`/fork` 让你选的却是用户消息，拿用户消息的编号去查，查不到，也就不会问你。我是从 RPC 模式调用 `fork` 测的，界面里的 `/fork` 走同一个函数，传的也是用户消息的编号。

就算把编号对上，还有几处限制：它不管 `/tree`；没有界面时不恢复；这一次任务跑完，检查点就清空；`git stash create` 也不包含还没有加入 Git 的新文件。

所以在 Pi 里用 `/tree` 回头时，自己先看一眼 `git diff`，决定代码要不要一起退。

## 什么时候别这么做

对话很短、没有改过文件，直接重开一个会话更清楚，什么都不会带过去。

离开的那一支里有不想再出现的东西，比如模型认定了一个错误的原因，摘要会把它一起带回来。这种时候该选不写摘要。

一条路走得够远，不分叉也会出问题：历史太长，模型装不下。下一课来压缩它，难的是从哪里下刀。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/14-branch.ts 10   # 前两节不要模型，第三节要接真实模型
node --test "src/session/*.test.ts"
```

第三节读 `LLM_BASE_URL`、`LLM_API_KEY` 和 `LLM_MODELS`（逗号分隔，可以写多个）。要和真 Pi 对照着跑，做法同第 13 课，设好 `PI_PACKAGE`。

数字来自 2026-12-28，两个模型都经过本地网关。任务只有这一个，每组 10 次；能看出“不提醒几乎必错”，看不出摘要和提醒在别的任务里差多少。

## 参考资料

- Pi 1.12.0，[`session-manager.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/session-manager.ts#L1629)：挪指针、带摘要分叉、抄出新文件。
- Pi 1.12.0，[`branch-summarization.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/compaction/branch-summarization.ts)：找公共祖先，总结离开的那一支。
- Pi 1.12.0，[Sessions](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sessions.md)：`/tree`、`/fork`、`/clone` 各自适合什么。
- Git，[`git stash`](https://git-scm.com/docs/git-stash)：`create` 只生成提交，不存进列表。
