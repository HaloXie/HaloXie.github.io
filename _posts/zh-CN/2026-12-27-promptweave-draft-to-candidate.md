---
title: "从草稿到候选版本：内容一样，指纹就必须一样"
description: "把草稿和它依赖的一切固定成一份快照，用规范化 JSON 算出内容指纹；再看数据库重排了键的顺序，怎样让草稿永远显示“未保存”"
date: 2026-12-27 11:20:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: promptweave-draft-to-candidate
permalink: /learn/promptweave/promptweave-draft-to-candidate/
categories: [AI]
tags: [prompt-engineering, content-hash, canonical-json, versioning]
image:
  path: /assets/img/promptweave-draft-to-candidate/cover.webp
  alt: "画架上的草图还在修改，旁边同一幅画已经封进透明的冰块并盖上指纹印"
toc: true
---

> **系列导读 · PromptWeave 第 7 篇**
>
> 第 4 篇从设计上说明了为什么要以完整快照发布。这一篇讲这份快照怎么造出来，以及怎样确认两份快照是同一份。
{: .prompt-info }

模型配置的编辑页上有一个规则：保存过的草稿，才能生成版本。页面拿表单内容和服务端的内容比一比，一样就算保存过。

有一段时间，只要参数填了两个以上，生成版本的按钮就永远是灰的。作者反复点保存，每次都提示成功，页面却一直说“有未保存的修改”。

两边的内容明明完全相同：

```json
{ "temperature": 0.2, "max_tokens": 800 }
{ "max_tokens": 800, "temperature": 0.2 }
```

只是顺序不同。PostgreSQL 的 `jsonb` 类型不保留键的原始顺序，存进去再读出来，就换了次序。页面拿两段 JSON 文本直接比较，自然不相等。

**“内容一样”要有一个精确的定义，不能靠两段文本看起来一样。** 这件事在算指纹时更要紧，因为后面的测试、审批和发布，都靠指纹认定是同一份内容。

## 先把依赖一起固定下来

候选版本（candidate）就是准备拿去测试和发布的那份内容。它要包含会改变结果的一切：

```ts
export const snapshotBodySchema = z.object({
  promptAssetId: z.uuid(),
  promptCode: z.string(),
  prompt: promptContentSchema.omit({ snippets: true }),
  /** Sorted by code. */
  snippets: z.array(frozenSnippetSchema),
  route: z.object({ defaultModel: modelReferenceSchema }),
  /** Sorted by name; in I2 only the default model. */
  models: z.array(modelReferenceSchema.extend({ content: modelConfigContentSchema })),
});
```

共享片段和模型配置，存的是**当时的完整内容**，不只是一个引用。只存“使用 `answer_format` 第 3 版”，将来就得保证那一版永远不被修改、不被删除，查一次历史还要跨好几张表。把内容抄进来，这一份就能独立读懂。

没有被正文用到的片段不放进去。作者可能选过一个片段的版本，后来又把引用删了，这个残留的选择不影响结果，也就不该改变指纹。

## 规范化：同样的内容，只有一种写法

接着用 SHA-256 对内容算出一串固定长度的指纹，也叫 hash。内容变一个字，指纹就完全不同。

问题是 SHA-256 只认字节。键的顺序、空格、数字写成 `1.0` 还是 `1`，都会得到不同的结果。所以先要规定一种唯一的写法，这叫**规范化**。

我们用的是现成的标准 RFC 8785（JSON Canonicalization Scheme，JCS）。它的核心规则是：去掉多余空白，键按固定的次序排列，数字和字符串用 JavaScript 的方式输出。好处是 JavaScript 的 `JSON.stringify` 已经符合最后一条，自己只要处理键的顺序和 JSON 放不下的值：

```ts
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item: unknown) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .toSorted(compareKeys)
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`);
    return `{${members.join(',')}}`;
  }
  // …… NaN、Infinity、函数等没有 JSON 写法的值，直接抛错
  return JSON.stringify(value);
}
```

两个容易忽略的地方：

- **排序不能用 `localeCompare`。** 它会随机器的语言设置变化，同一份内容在两台机器上可能算出两个指纹。标准要求按 UTF-16 编码的次序比较。
- **数组的顺序是有含义的，不能排序。** 所以共享片段和模型这两个列表，在放进快照时就分别按 `code` 和 `name` 排好，免得查询结果的次序影响指纹。

开头那个灰色按钮要先判断“草稿保存了没有”，这个判断也改成了用同一个函数，问题随之消失。

## 指纹能证明什么

| 指纹相同，能说明 | 不能说明 |
| --- | --- |
| 两份内容完全一致 | 内容是对的 |
| 测试过的和要发布的是同一份 | 测试通过了 |
| 没有被改动过 | 是谁、什么时候批准的 |

还有一个自然的结果：草稿改了几次又改回来，指纹和原来一样，系统就知道它仍是原来的候选，不必重新测试。这只对我们自己的配置成立：指纹里记的是模型名，厂商在同一个名字下更新了模型，指纹不会变，测试结果却可能变。所以要用带日期的固定版本名；拿不到固定版本时，旧的测试记录要设有效期。

## 差异要按“改了什么”来看

发布前，审批人要看这次和上次有什么不同。把两份快照的 JSON 直接对比，会得到一堆括号和缩进的变化。

所以把差异按类别列出来：正文模板、输入声明、输出要求、共享片段、默认模型、模型配置、模型参数。审批人看到“正文没变，模型参数 `temperature` 从 0.2 变成 0.7”，马上就知道该重点测什么。

模型参数单独算一类，是因为它藏在配置的深处，影响却可能比改一句话更大。

另外，草稿有错误时，虽然不能生成候选，差异仍然照常显示。起初只要草稿有错，我们就把差异也一起藏了起来，作者看着报错，却看不到自己到底改了哪里。

## 现在做到了哪里

到 2026 年 12 月，这条路已经走通：编辑草稿、逐字段诊断、处理冲突、生成不可变的候选、比较差异、不调用模型就预览渲染结果。

第 3、4 篇设计的那些，也做出来了一大半：用候选调用真实模型、发布到测试环境，生产环境的审批和回滚。还没有做的是流式输出和 fallback。整套系统也还没有部署到生产环境，等它接过真实流量，再接着写。

如果你自己的系统也要判断“是不是同一份配置”，可以先只做一件事：把比较的地方全找出来，确认它们用的是同一个规范化函数。我们的 bug 就出在算指纹时很小心，做一个普通的“是否已保存”判断时，却随手比了两段文本。

## 参考资料

- [RFC 8785：JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785)：键的排序、数字与字符串的输出规则。
- [PostgreSQL：JSON Types](https://www.postgresql.org/docs/current/datatype-json.html)：`jsonb` 不保留键的顺序、空白和重复键。
