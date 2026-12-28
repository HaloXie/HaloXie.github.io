---
title: "每天写给 AI 的英文，拿来练英语"
description: "我每天用英文给 Claude Code 写很多消息，错在哪却从来不知道。english-coach 在提交时给出修正版，把错误分类攒起来，再照着我自己的错误出题。"
date: 2026-12-27 11:50:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
image:
  path: /assets/img/english-coach-from-your-own-prompts/cover.webp
  alt: 键盘上方飘出一个聊天气泡，其中一个橙色方块被取出，变成一张卡片放进整齐的卡片盒
translation_status: pending
page_id: english-coach-from-your-own-prompts
permalink: /posts/general/english-coach-from-your-own-prompts/
categories: [Tools]
tags: [english-coach, claude-code, plugin, english, hook]
toc: true
---

> Can you refactor this function, it have too many if else branch.

这句话发给 Claude Code，它完全看得懂，马上开始重构。

问题也在这里。**AI 太能猜了，写错了也没有任何后果。**一句话里三处错误，它不提，我也不知道。明天接着写 `it have`，后天还是。

背单词、刷语法题我都坚持不下来，可是给 AI 写英文消息，我每天都在做。练习量早就够了，缺的只是有人指出来，再帮我记住。

所以我做了 [english-coach](https://github.com/cognirail/english-coach)，一个 Claude Code 插件。你照常写英文，它在旁边改。

## 写的时候看到什么

发出上面那句话，大约一秒后，界面里多出一条提示：

```text
english-coach 修正版：
Can you refactor this function? It has too many if-else branches.
完整反馈：http://127.0.0.1:53817/
```

工作没有被打断，Claude 照样去重构。想知道错在哪，点开链接：

![记录页：原文下面列出三处纠错，分别标为标点大小写、主谓一致、单复数，每处附一条语法规则，最后是修正版](/assets/img/english-coach-from-your-own-prompts/review.webp)
_截图：english-coach 看板的记录页，内容为虚构的演示数据。_

每处错误有三样东西：怎么改、属于哪一类、背后是什么规则。规则是最有用的部分，“many 后面接复数”下次还用得上，“branch 改成 branches”用过就没了。

看板里还能看到哪类错误最多，以及每一百个英文词错几处。后一个数字按周连成一条线，有没有进步一看就知道。

![练习页：两道时态改错题，第一题判对，第二题判错，每题附讲解和参考答案](/assets/img/english-coach-from-your-own-prompts/practice.webp)
_截图：练习页的前两题，内容为虚构的演示数据。_

错题攒够以后，可以挑一类来练。题目照着你自己写错过的句子出，每次最多 5 道，改完由模型判分。

## 一次调用不够，所以分成两次

最早的想法很简单：把消息发给模型，让它改正、分类、讲解、翻译，一次全做完。

这样太慢。消息要等纠错回来才能交给 Claude，每发一句都多等好几秒，用不了一天就会想关掉它。

于是拆成两步：

| | 短改写 | 完整反馈 |
| --- | --- | --- |
| 做什么 | 只给修正版 | 逐处纠错、分类、规则、中文翻译 |
| 什么时候 | 消息发出之前，你在等 | 消息发出之后，后台慢慢做 |
| 上限 | 7 秒，超时就放弃 | 30 秒 |
| 失败了 | 提示一句，原话照常发出 | 记录里标上错误 |

**让人等着的那一步，只做非等不可的事。**

修正版还会作为旁注一起交给 Claude，帮它理解你想说什么，同时注明：和原文冲突时以原文为准。否则只要改偏一次，Claude 就可能按错的意思去做另一件事。

## 最难的部分：判断哪些是你写的

我以为难点会是纠错，其实模型改英文很稳。真正反复出问题的，是**它总去纠正不是我写的英文**。

我给 Claude Code 发的消息里，很多英文是贴进来的：一段报错、一条 `git` 命令、别的工具自动发来的通知。把报错信息的语法改通顺没有意义，更糟的是这些“错误”会算进我的统计。

规则先挡掉一批：斜杠命令、带代码块的、太长或太短的、中文超过三成的、长得像终端输出的。但规则永远补不完。比如一句中文提问里夹着一行英文报错，怎么写规则？

后来加了一层，让模型在改写时顺便回答一个问题：里面有没有哪怕一句是用户自己写的？它和改写在同一次调用里完成，不增加等待。没有，就什么都不显示，也不进统计。

12 月 9 日，我用 98 条历史消息重跑了一遍，其中 47 条是贴进来的，挡住了 46 条。

规则和模型分工的办法，别处也用得上：**一眼能看出来的交给规则，又快又免费；要读懂内容才知道的，才问模型。**

## 用之前要知道的

**题目和判分会出错。**看上面第二张截图的第 2 题：`The server has crashed again` 本来就是对的英文，模型却当成错句出给我改，还判我没改对。出题和判分用的都是模型，它为了凑一道“时态错误”，会把没错的句子也算上。讲解说不通时，相信你自己查到的语法，别相信分数。

**你写的内容会发给模型服务。**默认是 Anthropic，用你自己的 API key，不经过我的服务器。Claude 的订阅登录不能代替 API key，要另外建一个。每条纠错调用两次模型，费用由你承担。有不想发给模型的内容，先关掉插件。

**打开看板不用登录。**它只在本机打开，别的网站访问不了；但同一台电脑上的其他账户可以。他们能看你的记录，还能把模型地址改成自己的服务器，从而拿到你的 API key。多人共用的 Mac 不要一直开着它。

**目前只支持 macOS，讲解只有中文。**

## 安装

需要 Node.js 24 以上。先装插件：

```sh
claude plugin marketplace add cognirail/english-coach
claude plugin install english-coach@english-coach
```

再把 API key 存进系统的钥匙串，命令会提示你粘贴，不会写进任何文件：

```sh
security add-generic-password -s english-coach -a anthropic -w
```

新开一个会话，写一句不少于 8 个词的英文。没看到提示，就输入 `/english-coach:dashboard`，在设置页点“连通测试”。

用上一两周，再打开看板看错误分布。我的建议是只盯最多的那一类，练到它掉下去，再换下一类。
