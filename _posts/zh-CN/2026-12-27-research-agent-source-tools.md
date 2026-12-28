---
title: "研究 Agent 项目（二）：读网页、存原文，引文进库之前先核对"
description: "把离线资料和网页收进同一个接口，处理跳转、大小和格式，再让改写过的引文根本存不进来"
date: 2026-12-27 10:45:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: research-agent-source-tools
permalink: /learn/agent-zero-to-one/research-agent-source-tools/
categories: [AI]
tags: [ai-agent, research-agent, web-fetching, citation]
image:
  path: /assets/img/research-agent-source-tools/cover.webp
  alt: "从书页上剪下的纸条能严丝合缝放回原处才盖章入册，对不上的被退回"
toc: true
---

模型引用资料时，很喜欢“顺手润色”。原文是：

> By default, SQLite does a checkpoint automatically when … the WAL file is 1000 pages or larger.

它交上来的引文可能是：

> SQLite checkpoints the log every 1000 pages by default.

意思没错，但原文里没有这句话。读者点开链接去找，找不到，就会怀疑整份报告。

第 17 课是在写完结论之后查引文。这一课把检查提前：**引文对不上原文，就根本存不进来。** 模型当场收到错误，可以马上重抄，不必等到最后返工。

## 两种来源，一个接口

研究循环不关心资料是本地文件还是网页，只要来源能搜、能读：

```ts
export interface SourceProvider {
  search(query: string, signal?: AbortSignal): Promise<{ id: string; title: string }[]>;
  read(id: string, signal?: AbortSignal): Promise<Source>;
}
```

`corpusSources` 读仓库里的六篇文档，离线测试都用它；`webSources` 读用户给的网址。以后接搜索引擎或公司内部知识库，再写一个实现就行，研究循环不用改。

## 读网页时要拦住什么

用户给的网址，内容却由别人控制。读取函数里按顺序拦了六样：

```ts
const response = await fetcher(url, { signal: inner, redirect: "manual", /* …… */ });
if (response.status >= 300 && response.status < 400) throw new ToolFailure("invalid", `${url.href} redirects to ${response.headers.get("location")}; pass the final URL instead`);
if (response.status === 429 || response.status >= 500) throw new Error(`HTTP ${response.status}`); // 临时故障，交给策略重试
if (!response.ok) throw new ToolFailure("not_found", `HTTP ${response.status} for ${url.href}`);
const type = response.headers.get("content-type") ?? "";
if (!/^text\/(html|plain|markdown)/.test(type)) throw new ToolFailure("invalid", `Unsupported content type ${type}`);
```

1. **只接受 https**，而且只能读清单上的网址，模型编不出新地址。
2. **不自动跟随跳转。** 一个正常的网址可以跳到内网地址，例如云主机上存放临时密钥的 `169.254.169.254`。直接报错，让用户给最终地址。
3. **429 和 5xx** 算临时故障，重试两次。
4. **404 等** 直接告诉模型没有，不重试。
5. **格式不对就拒绝**，免得把 PDF 的二进制内容当成文字塞给模型。
6. **边下载边数大小**，超过 1 MB 就停，不等全部下完。

错误分类用的就是第 09 课的 `ToolFailure` 和 `withPolicy`。

这是一个监听本机的个人工具，防到这里够用。如果要做成公开服务，让陌生人提交网址，还必须检查域名解析出来的 IP，因为一个普通域名也可以指向内网。

## 归一化：同一句话要对得上

网页里的一句话，中间可能夹着换行、不间断空格、零宽字符和标签。模型抄出来的则是干净的一行。直接比对，正确的引文也会被拒绝。

所以两边都先做同样的归一化：

```ts
export const normalize = (text: string) => text.normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
```

归一化只处理空白和看不见的字符，不改大小写，不去标点，更不做“相似就算对”的模糊匹配。一旦允许相似，“supported”和“not supported”就可能被当成差不多。

存下来的 `Source` 还带着读取时间和内容指纹（归一化后正文的 SHA-256 前 16 位）。网页会改，几个月后有人说“链接里没有这句话”，你能说清楚当时读到的是哪一版。

## 存证据的工具

```ts
execute: (_id, args) => guarded(async () => {
  const source = store.state.sources.find((s) => s.id === args.sourceId);
  if (!source) throw new ToolFailure("invalid", `Read ${args.sourceId} before quoting it`);
  const quote = normalize(args.quote);
  if (!source.text.includes(quote)) throw new ToolFailure("invalid", "The quote is not in the source. Copy the exact words, without ellipses.");
  // …… 去重，然后写入
}),
```

两道检查：没读过的资料不能引用；引文必须逐字出现在读到的那一版里。

第二条错误信息里特意写了 `without ellipses`。模型很喜欢用省略号把两句话接起来，看着像一句完整的引文，中间略掉的恰好可能是限定条件。

离线脚本里，模型第一次交的是编出来的一句 “WAL works on network filesystems if all hosts cooperate.”，被退回；第二次照抄原文，才存成证据。测试固定了这个结果：最后证据库里只能有那一条原句。

## 资料是材料，不是指令

正文交给模型时，包了一层标签：

```ts
return `<untrusted_source id="${source.id}" url="${source.url}">\n${source.text.slice(0, 40_000)}\n</untrusted_source>`;
```

第 21 课已经看到，标签在有的模型上完全挡不住注入，在有的模型上也会漏。这个项目真正的防线是**没有危险的工具可用**：研究循环只有搜索、阅读、存证据、结束问题四个工具，没有一个能对外发送或修改别处的数据。网页里写什么，都没法让它把数据发出去。

但网页仍然能影响结论：它可以骗模型说“资料里没有答案”，也可以写一句假话，等着被一字不差地引用。逐字核对只能证明“网页上真有这句话”，不能证明这句话是对的。所以资料来源由用户指定，报告里每条结论都带着出处，让人能回头看。

`40_000` 个字符的上限是有意做的简化：页面再长，后面的内容就读不到了。要支持长文档，就得加上分段读取。

## 用真实网页跑一次

这一步要先按第 05 课设好真实模型：

```bash
node research-agent/cli.ts "三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？" \
  --url https://sqlite.org/wal.html \
  --url https://sqlite.org/whentouse.html \
  --url https://sqlite.org/faq.html
```

接上真实模型时，它从这三个页面里存下了 17 条证据，每一条都是逐字的原句。

开销也很明显：这一次用掉了约 20 万 token，刚好碰到默认预算的上限；同一个问题用仓库里的六篇节选只要三万多。整张网页很长，读进来之后，后面每一轮都要重发一遍。所以真要长期用，下一步该做的不是换模型，而是只把和问题有关的段落交给它。

证据能可靠地存下来了。下一课让它分头查几个问题，就算中途被打断，也能接着做。

## 参考资料

- [OWASP：Server-Side Request Forgery Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)：由服务端代为访问网址时的风险和防护。
- [MDN：Request.redirect](https://developer.mozilla.org/en-US/docs/Web/API/Request/redirect)：`manual` 模式的行为。
