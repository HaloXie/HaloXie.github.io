---
title: "MCP：把外部能力接进 Agent，并决定哪些不接"
description: "把同一份资料做成 MCP 服务再接回 Agent，看清 Tool、Resource、Prompt 分别给谁用，以及 2026-07-28 版协议去掉了什么"
date: 2026-12-27 10:20:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: mcp-for-agent-tools
permalink: /learn/agent-zero-to-one/mcp-for-agent-tools/
categories: [AI]
tags: [ai-agent, mcp, tool-calling]
image:
  path: /assets/img/mcp-for-agent-tools/cover.webp
  alt: "书架、工具箱和抽屉用同一种插头接到一块面板上，其中一个插口特意盖着没有接"
toc: true
---

研究助手的 `search_docs` 写在自己的代码里。现在同事想在编辑器里用它，另一个团队想在聊天机器人里用它。每接一处，就要按那边的格式重写一遍工具定义、参数校验和调用代码。

MCP（Model Context Protocol）解决的就是这件事：**工具的提供方按统一协议写一次服务，任何支持 MCP 的程序都能连上来用。** 它不让模型变聪明，也不替你判断该不该用这个工具。

## 三样东西，各归谁用

一个 MCP 服务可以提供三类内容，区别在于**谁决定使用它**：

| 类型 | 谁来决定用 | 例子 |
| --- | --- | --- |
| Tool | 模型 | 搜索文档、创建工单 |
| Resource | 宿主程序或用户 | 一篇文档、一张表的结构 |
| Prompt | 用户主动选择 | “按这个模板写周报”的命令 |

最常见的错误是全做成 Tool。用户想把某篇文档附进对话，本来点一下就行；做成 Tool，就得指望模型猜到该去读它。

## 写一个服务

用官方 TypeScript SDK v2，搜索做成 Tool，每篇文档做成 Resource：

```ts
serveStdio(() => {
  const server = new McpServer({ name: "sqlite-docs", version: "1.0.0" });

  server.registerTool(
    "search_docs",
    {
      description: "Search the local SQLite docs. Returns ids and titles only.",
      inputSchema: z.object({ query: z.string().min(1).describe("English keywords") }),
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => ({ content: [{ type: "text", text: searchDocs(query).map((doc) => `${doc.id}: ${doc.title}`).join("\n") || "No match." }] }),
  );
  // ……再用 registerResource 注册每一篇文档
  return server;
});
console.error("sqlite-docs ready"); // stdout 是协议通道，日志只能写 stderr
```

最后一行注释值得记住。用标准输入输出通信时，`stdout` 上每个字节都要符合协议，随手一句 `console.log` 就会让客户端解析失败，而且报错往往看不出原因。

服务和客户端在同一台电脑上，用 `stdio`，客户端直接启动它；要给别人远程访问，用 Streamable HTTP，那就得自己做登录和权限。

## 接回 Agent 时，只接要用的

连上服务后，不要把它提供的工具一股脑交给模型：

```ts
const allowed = new Set(["search_docs"]); // 服务以后多出来的工具不会自动进 Agent
const tools = (await client.listTools())
  .filter((tool) => allowed.has(tool.name))
  .map((tool) => ({ name: `docs_${tool.name}`, /* …… */ }));
```

```text
协议版本 2026-07-28；工具 search_docs；资源 6 个
wal-checkpoint
```

白名单有两个作用。安全上，服务明天加了一个 `delete_doc`，你的 Agent 不会自动多出删除能力。效果上，每个工具的说明都要占上下文，几个服务加起来上百个工具，模型更容易选错。

名字前加上 `docs_`，是因为两个服务很可能都有一个叫 `search` 的工具。

还有一点要当心：上面的 `readOnlyHint` 只是服务自己的说法。规范写得很明白，**来自不可信服务的工具注解，应当视为不可信**。一个标着“只读”的工具完全可以删东西。能不能调用、要不要确认，由你这一侧决定，第 10 课的护栏照样要用。

## 2026-07-28 版：每个请求自带信息

很多教程还在讲“先发 `initialize` 握手，拿到 session id，再发请求”。最新的 2026-07-28 版把这两样都去掉了，改动很大：

| 以前 | 现在 |
| --- | --- |
| 先 `initialize`，协商版本和能力 | 每个请求在 `_meta` 里带上协议版本和客户端能力 |
| 服务端要记住 session | 协议层没有会话，请求之间互不依赖 |
| 想知道服务会什么，看握手时返回的信息 | 调用 `server/discover` |
| 服务执行到一半，反过来问客户端 | 返回“还需要这些输入”，客户端补齐后重新请求 |

好处在部署时最明显：请求可以打到任意一台机器，前面放个普通的负载均衡就行，不用保证同一个用户总是落在同一台上。

同一版还弃用了 Roots、Sampling 和 Logging，以及旧的 HTTP+SSE 传输。弃用不等于马上不能用，协议规定至少保留 12 个月，但新项目不要再用它们。

写例子时我踩到一个坑：Pi 的客户端默认仍会先按旧方式握手。如果服务两版都支持，谈下来的就是 2025-11-25 版；如果服务只支持新版，客户端会自动切过去。想固定用新版，得写明：

```ts
const client = new McpClient({ name: "lesson-20", version: "1.0.0", protocol: "2026-07-28" });
```

所以别看到“支持 MCP”就默认是最新版。连上之后，把协商出来的协议版本打印出来看一眼。

## 什么时候不需要 MCP

- **只有你自己的 Agent 用**：直接写成函数，少一个进程，少一层协议，调试也容易。
- **已经有好用的命令行工具**：能执行命令的 Agent 可以直接用 `gh`、`kubectl`，它们的用法，模型大多见过。
- **只调用一两个 HTTP 接口**：包一个 `fetch` 就够。

有两个以上不同的程序要用同一套能力，或者你想把能力提供给别人的 Agent，这时 MCP 才开始划算。

## 对面也是一个 Agent 时：A2A

MCP 连的是工具：你给参数，它给结果，缺了什么，补齐再调一次。假如对面是另一家公司的差旅 Agent，情况就不同了。你说“订下周三去上海的票”，它可能要办上半小时，先自己查航班、比价格，中途再回来问你“早班还是晚班”，答完接着办。它用什么模型、有哪些工具，也不会告诉你。

A2A（Agent2Agent）协议就是为这种关系设计的：

| | MCP | A2A |
| --- | --- | --- |
| 对面是什么 | 工具和资料 | 另一个独立的 Agent |
| 怎么知道它会什么 | 列出工具和参数 | 读它的 Agent Card：一份写明技能、地址和登录方式的 JSON |
| 发过去什么 | 一次调用的参数 | 一条消息，说清要办的事 |
| 拿回来什么 | 调用结果 | 简单的直接回一条消息；复杂的给一个 Task，可以查进度、补充信息、取消 |

Task 的状态里，最能看出差别的是 `TASK_STATE_INPUT_REQUIRED`：它停下来等你回答，答完接着办同一件事。还有一个 `TASK_STATE_AUTH_REQUIRED`，表示需要额外授权。规范特别提醒，任务进入这个状态，只表示它在等授权，不代表已经允许它做任何操作。

两种协议可以一起用：你的 Agent 用 A2A 找到差旅 Agent，差旅 Agent 再用 MCP 查自己的航班库。

第 19 课那种子 Agent 用不着 A2A。它们和主 Agent 在同一个程序里，一次函数调用就够了。等到对面归另一个团队管、单独部署，再考虑它。

接入外部服务，等于把外面写的文字直接交给模型读。下一课看一段不起眼的文字怎样让 Agent 做出用户没有要求的事。

## 参考资料

- [A2A 规范 1.0](https://a2a-protocol.org/v1.0.0/specification/) 与[A2A 和 MCP 的分工](https://github.com/a2aproject/A2A/blob/main/docs/topics/a2a-and-mcp.md)：Agent Card、Task 状态和授权说明的依据，查证于 2026-12-27。
- [Hello-Agents 第十章：智能体通信协议](https://github.com/datawhalechina/Hello-Agents/blob/main/docs/chapter10/%E7%AC%AC%E5%8D%81%E7%AB%A0%20%E6%99%BA%E8%83%BD%E4%BD%93%E9%80%9A%E4%BF%A1%E5%8D%8F%E8%AE%AE.md)：MCP、A2A 和仍在早期的 ANP 放在一起对比。
- [MCP 规范 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) 与[变更记录](https://modelcontextprotocol.io/specification/2026-07-28/changelog)：本课协议部分的依据，查证于 2026-12-27。
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)：例子使用的 `@modelcontextprotocol/server` 2.6.0。
