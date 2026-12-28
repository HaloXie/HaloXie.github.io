---
title: "研究 Agent 项目（五）：CLI、断线续传的 SSE 接口，和发布前的检查"
description: "同一份事件记录同时供命令行和网页使用，网络断开后从漏掉的那一条接着收；最后定下每次改动要过的门槛，并回看整门课"
date: 2026-12-27 11:00:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: research-agent-release
permalink: /learn/agent-zero-to-one/research-agent-release/
categories: [AI]
tags: [ai-agent, research-agent, sse, http-api, release]
image:
  path: /assets/img/research-agent-release/cover.webp
  alt: "发射塔沿着线送出一串珠子，断开的地方重新接上后，先补发漏掉的几颗"
toc: true
---

研究 Agent 已经能在终端里跑。给它做个网页，用户点“开始”，然后盯着进度。两分钟后，他坐电梯，手机断网十秒。

常见的结局有两种：页面卡在断线前的进度，再也不动；或者请求一断，后台的研究也跟着停了，前两分钟的钱白花。

这两个问题的原因相同：把“研究在进行”和“有人在看”绑在了同一个 HTTP 请求里。把它们拆开，问题就都没了。

## 开始和观看，分成两个请求

| 请求 | 作用 |
| --- | --- |
| `POST /runs` | 开始一次研究，立刻返回编号，不等结果 |
| `GET /runs/:id/events` | 观看进度，断了可以再连 |
| `GET /runs/:id` | 取当前状态和报告 |
| `POST /runs/:id/cancel` | 取消 |
| `POST /runs/:id/resume` | 出错或取消之后接着跑 |

```bash
node research-agent/server.ts

curl -X POST localhost:8787/runs -H 'content-type: application/json' \
  -d '{"goal":"网络盘能不能用 WAL"}'
curl -N localhost:8787/runs/<编号>/events
```

## 断线续传：事件自带编号

进度用 SSE（Server-Sent Events）推送，它就是一个不断开的 HTTP 响应，服务端一条条往里写文本：

```text
id: 1
event: started
data: {"type":"started","goal":"网络盘能不能用 WAL","seq":1,…}

id: 2
event: planned
data: {"type":"planned","questions":[…],"seq":2,…}
```

SSE 规范里正好有续传的约定：浏览器的 `EventSource` 断线后会自动重连，并在请求头 `Last-Event-ID` 里带上收到的最后一个 `id`。

第 26 课的事件记录本来就有连续的序号，直接拿来当 `id` 就行。服务端要做的只有两步，先补发漏掉的，再接着推新的：

```ts
// 补发和订阅之间没有 await，中间不会漏事件
const missed = store.events.slice(after);
for (const event of missed) send(event);
// ……
const unsubscribe = store.subscribe((event) => { send(event); /* …… */ });
```

那行注释很关键。如果在补发和订阅之间等待了别的操作，这个空隙里产生的事件，两边都不会发出去。

另外每 15 秒发一行注释 `: keep-alive`，免得中间的代理以为连接空闲，把它关掉。

研究结束后，服务端会关掉连接，而 `EventSource` 不知道这是正常结束，还会来重连。这时服务端回一个 204，规范规定浏览器收到它就不再连。

## 命令行用的是同一份记录

CLI 没有另写进度逻辑，而是订阅同一个 `RunStore`，把事件变成一行中文：

```text
  拆成 1 个问题：WAL 模式能不能用在网络文件系统上？
  读了 wal-overview
  证据 e1 ← wal-overview
  q1：有证据
  c1：通过
```

进度写到标准错误，报告写到标准输出，所以 `node research-agent/cli.ts "……" > report.md` 得到的文件里只有报告。

按 Ctrl+C，它会停在当前步骤，记下“用户取消”，并打印接着跑的命令。

## 服务重启后

启动时，服务会扫一遍记录目录，把没做完的研究接着跑完。但有两类不能自动接着跑：用户自己取消的，和中途出错停下的，后者自动重跑多半会再错一次。这两种都会写入一条 `interrupted` 事件，恢复时跳过，要接着跑就手动调 `resume`；进程被杀掉时来不及写这条事件，重启后那次研究就会接着跑。

这种区分只看状态是看不出来的，它们都是“没有完成”。记录了发生过什么，才分得清。

## 对外之前必须补上的

这个服务只监听 `127.0.0.1`，请求只接受 JSON，正文限 20 KB，同时最多跑两个研究。它还会核对请求头里的 `Host`：恶意网页可以把自己的域名改指到 `127.0.0.1`，再借你的浏览器访问本机服务（DNS rebinding），只监听本机挡不住这种办法。

作为个人工具够用，直接放到公网不行，至少还缺：

- 登录，以及“只能看自己的研究”的检查。编号虽然是随机的 UUID，但不能当密码用；
- 按用户限制用量，否则一个人就能花光额度；
- 第 25 课提到的内网地址拦截；
- 把事件从本机文件换成数据库，才能跑多个实例。

代码里用注释写明了为什么只监听 `127.0.0.1`，免得几个月后有人忘记，顺手改了监听地址。

## 每次改动前要过的检查

| 检查 | 命令 | 什么时候跑 |
| --- | --- | --- |
| 类型 | `pnpm typecheck` | 每次改动 |
| 离线测试 | `pnpm test` | 每次改动，不到 1 秒，不花钱 |
| 真实模型评估，5 题各 3 次 | `node research-agent/evals/run.ts 3` | 改提示、换模型、改工具说明之后 |

离线测试管**程序的规矩**：改写的引文存不进来、断在哪里都能续、预算不会重置、断线不丢事件。这些每次都必须全过。

真实评估管**模型的表现**：第 27 课最后的成绩是 12/15。它会波动，所以比较的是改动前后有没有明显变差，并且要看是哪一题。

把两类混在一起，要么因为模型偶尔波动把正常的改动拦下来，要么大家习惯了“它偶尔会红”，真出问题时也不看了。

## 回看整门课

从第 01 课的“谁决定下一步”到这里，这个项目用上了几乎每一课：

| 项目里的部分 | 来自 |
| --- | --- |
| 固定的六步流程，只在找证据时交给模型 | 第 01、16 课 |
| 找证据的循环和结束条件 | 第 06、15 课 |
| 工具说明、错误分类、重试 | 第 08、09 课 |
| 事件记录、恢复、预算 | 第 12、22 课 |
| 引文核对和独立评审 | 第 17 课 |
| 外部内容拿不到危险工具 | 第 21 课 |
| 固定题目，改一处跑一遍 | 第 23 课 |

写到最后，不到 800 行代码里，直接写给模型看的提示只有几十行。剩下的大部分在回答同样几个问题：**这一步能不能信？失败了会怎样？再跑一次会不会重复？**

模型会继续变强，今天要绕的弯，明年也许就不用绕了。这几个问题还是要有人回答。

想继续练习，可以按这个顺序加功能，每加一样都先写下怎样算做完：分段读取长文档；接一个搜索服务当新的资料来源；让两个问题同时研究，再比较时间和费用。

## 参考资料

- [WHATWG HTML：Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)：`id` 与 `Last-Event-ID` 的约定。
- [项目完整代码](https://github.com/HaloXie/HaloXie.github.io/tree/master/examples/agent-zero-to-one/research-agent)。
