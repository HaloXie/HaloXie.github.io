---
title: "让模型写脚本调工具，输入少了九成，它也更容易自信地报错数"
description: "把几十次工具调用写成一段脚本，中间结果不进上下文；省下多少、脚本放在哪里跑才安全，以及被截断的文件怎样让真 Pi 也数错"
date: 2026-12-28 09:50:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-code-mode
permalink: /learn/build-pi-agent/pi-code-mode/
categories: [AI]
tags: [ai-agent, pi, code-mode]
image:
  path: /assets/img/pi-code-mode/cover.webp
  alt: "玻璃柜里的机械臂自己清点一长排抽屉，柜台外的店主只从小窗口接过一张写好总数的纸条"
toc: true
---

问模型：订单 1001 到 1040 里，已退款的一共退了多少元？它有一个 `get_order` 工具，一次查一个订单。

`gpt-5.4-mini` 干得很利落，一条回复里发了 40 个调用，全部拿到结果，然后报出一个数。10 次，每次的数都不对。

查得没有问题，错在最后一步：它要在心里把十几笔金额加起来。

换一种方式，让它写一段脚本，大意是：

```js
const ids = Array.from({ length: 40 }, (_, i) => 1001 + i);
const orders = await Promise.all(ids.map(async (id) => JSON.parse(await tools.get_order({ id }))));
return orders.filter((o) => o.status === "refunded").reduce((sum, o) => sum + o.refund_cents, 0) / 100;
```

10 次对了 9 次。40 个订单的内容在脚本里用完就扔，模型只看到最后那个数。

这种做法叫 **code mode**：给模型一个 `codemode` 工具，参数是一段代码，代码里能调用别的工具。Pi 自带了它，默认不打开。

## 省多少，看任务

同样四个任务，直接调工具和写脚本各跑 10 次。token 是一次任务里所有请求加起来的中位数：

| 任务 | 做法 | gpt-5.4-mini 答对 | 输入 / 输出 token | Claude Haiku 5.5 答对 | 输入 / 输出 token |
| --- | --- | ---: | ---: | ---: | ---: |
| 40 个订单，算总额 | 直接 | **0** | 7273 / 635 | 10 | 16230 / 2641 |
| | 脚本 | 9 | 829 / 129 | 10 | 2005 / 420 |
| 48 张发票，每页 10 张 | 直接 | **0** | 7599 / 113 | 10 | 11747 / 2112 |
| | 脚本 | 10 | 795 / 110 | 10 | 1670 / 301 |
| 12 条反馈，挑出抱怨配送的 | 直接 | 10 | 829 / 201 | 10 | 2104 / 1166 |
| | 脚本 | 10 | 963 / 84 | 10 | 1852 / 739 |
| 查 1 个订单 | 直接 | 10 | 560 / 34 | 10 | 1177 / 142 |
| | 脚本 | 10 | 838 / 48 | 10 | 1610 / 142 |

前两个任务，输入少了将近九成。翻页那个最明显：直接调要 6 次请求，每次都把前面几页重新发一遍；脚本自己循环，只要 2 次请求，Haiku 从 29.5 秒降到 8.7 秒。

第三个任务，输入几乎没有差别。“等了十一天箱子才到，孩子生日早过了”是不是在抱怨配送，代码判断不了，脚本只能把 12 条原文都交回来，让模型自己读。

第四个反而更贵，因为工具说明变长了，而每次请求都要带上它。

**中间结果能用代码处理完的，才省得下来。** 要读懂内容才能判断的，放进脚本只是绕了一圈。

两种都给它，让它自己选呢？查一个订单时，两个模型都不写脚本；40 个订单时，两个都写。翻页时 Haiku 每次都写，小模型 10 次里只有 3 次写了，也正好只对了这 3 次。它看到的第一步是“取第一页”，直接调显得更省事，等发现有 5 页时，已经走在那条路上了。

## 这段代码在哪里跑

脚本是模型写的，模型又会读到网页、邮件和别人的代码，里面可能藏着指令。这段代码不能信。

Node 自带的 `node:vm` 看起来正合适：它能给代码一个全新的全局环境，里面没有 `process`，没有 `require`。我把同样几段恶意脚本放进三种环境里各跑一遍：

| 脚本想做什么 | `node:vm` | 子进程 + `--permission` | 真 Pi 的 QuickJS |
| --- | --- | --- | --- |
| 读环境变量里的密钥 | **读到了** | 读不到 | 没有 `process` |
| 读 `/etc/hosts` | **读到了** | 拒绝 | 没有 `process` |
| 起一个子进程 | **成功** | 拒绝 | 没有 `process` |
| 发网络请求 | **成功** | 拒绝 | 没有 `process` |
| `while (true) {}` | 1 秒后停下 | 停下 | 停下 |
| `while (true) await null` | **整个程序卡死** | 停下 | 停下 |
| 不停地占内存 | **整个程序崩溃** | 只有脚本退出 | 脚本里报错 |
| 给主程序发信号 | **成功** | **成功** | 没有 `process` |

`node:vm` 是怎么被绕过去的？只用了一行：

```js
tools.constructor.constructor("return process")()
```

`tools` 是主程序传进去的对象。顺着它的 `constructor` 往上走两步，就到了主程序的 `Function`，用它造出来的函数，跑在主程序的环境里。新的全局环境确实是干净的，但只要递进去一个外面的对象，就等于递进去一扇门。而脚本要调工具，就非递不可。

Node 的[文档](https://nodejs.org/api/vm.html)第一段就写明了：`node:vm` 不是安全机制，不要用它跑不受信任的代码。

`mini-pi` 用的是第二列：另起一个 Node 进程，打开权限模型，不给环境变量，限制内存。上一个系列的[沙箱那课](/learn/agent-zero-to-one/sandbox-permissions-hitl/)写过这套参数，也写过它的边界：Node 官方把它比作安全带，防失手，不防恶意代码。表里最后一行就是例子，脚本能给主程序发信号，也就能杀掉它。

脚本和主程序之间只靠消息说话：

```ts
const child = spawn(process.execPath, ["--permission", "--max-old-space-size=128", "--input-type=module", "-e", CHILD], {
  cwd: tmpdir(),
  env: {},
  stdio: ["ignore", "ignore", "ignore", "ipc"],
});
```

脚本里的 `tools.get_order({ id: 1001 })` 变成一条消息发出来，主程序执行完，再把结果发回去。

写这一段时要记住，**消息也是不可信的**。脚本拿得到 `process.send`，可以绕开我写的包装，自己造消息。我的第一版只要收到一条 `null`，主程序就会崩溃。补上这一条，又漏了另一种：错误信息那个字段里放的不是文字，而是 `{ toString: 1 }` 这样的对象，主程序想把它转成文字，照样崩溃。脚本不停地 `console.log`，也能把主程序的内存占满。现在每个字段都先查类型，有一个不对就结束脚本；输出累计超过 1 MB，也结束脚本。

还有一条：脚本里的调用，要走和平时一样的执行器。[第 07 课](/learn/build-pi-agent/pi-tool-validation-hooks/)的参数校验和批准都在那里。如果脚本直接调工具的 `execute`，用户设好的“写文件要先问我”就被绕过去了。所以 `codemodeTool` 的 `executeTools` 没有默认值，不传就通不过类型检查。Pi 的嵌套调用[也走同一条路](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/extensions/codemode/tool.ts#L7-L11)。

## Pi 为什么带了一整个 JavaScript 引擎

Pi 用的是 QuickJS，一个很小的 JavaScript 引擎，编译成 WebAssembly，在单独的线程里跑。脚本看不到 Node，因为它根本不在 Node 里：[没有定时器、`fetch`、`process`、`require`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/codemode/README.md)，能碰到外面的只有递进去的工具。权限模型是先有一扇门再上锁，这里是没有门。

启动还更快：我这台机器上，QuickJS 起一次的中位数是 18 毫秒，起一个 Node 进程是 33 毫秒。

读源码时我发现还有一个好处，和[上一课](/learn/build-pi-agent/pi-crash-recovery/)有关。脚本读了 199 个文件，读第 200 个时进程被杀，怎么恢复？变量都在内存里，已经没了。

Pi 的 `durable` 包的办法是[把脚本从头再跑一遍](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/codemode/codemode.ts#L1-L16)，但不再真的调工具：之前每个结果都记了下来，按原来的顺序喂回去。跑到第 200 个，再接着做真的。

这要求脚本每次跑都一模一样，发出同样的调用。`Date.now()` 和 `Math.random()` 就会捣乱。引擎握在自己手里，[时钟和随机数都能换成固定的](https://github.com/earendil-works/pi/blob/v1.12.0/packages/codemode/src/runtime/vm.ts#L23-L34)；Node 进程里很难做到这么彻底。所以在 `durable` 里，`codemode` 被打断了可以自动重跑，单独的 `read` 反而不行。

`mini-pi` 做不到这一点，主程序被杀以后，那段脚本就是“不知道做没做完”。脚本自己报错的情况好一些，至少能说清已经做过什么：

```text
脚本失败：TypeError: Cannot read properties of null (reading 'x')

在这之前已经完成 1 次调用：write({"n":7})
```

脚本报错不会撤销已经做过的事。只告诉模型“失败”，它会把整段重跑一遍。

## 算出来是 0，也不会报错

直接调工具时，模型看着结果说话。写脚本时，它在看到结果之前就要写好怎么处理。猜错了会怎样？

工具返回的是一段 JSON 文字，不是对象。我第一版的说明里提过一句“成功时返回字符串”，`gpt-5.4-mini` 没有理会，直接写 `order.status === "refunded"`。在字符串上取 `status` 得到 `undefined`，不报错，筛出来一个都没有：

> 已退款订单共退了 0 元。

后来我把说明改成类型签名的写法，`tools.get_order(args: { id: number }): Promise<string>`，再加一句“内容是 JSON 的要先 `JSON.parse`”。和完全不写返回类型相比，各跑 10 次：

| | gpt-5.4-mini 答对 | Claude Haiku 5.5 答对 | Haiku 的请求次数 |
| --- | ---: | ---: | ---: |
| 不写返回类型 | **0/10** | 10/10 | 4 |
| 写明是字符串 | 7/10 | 10/10 | 2 |

Haiku 两边都对。没写返回类型时，它会先写一段小脚本看看结果长什么样，再写正式的，多花两次请求。小模型不看。同一组我又跑过几遍，写明以后，小模型 10 次里能对 9 次或 10 次。剩下的错误我抽了两个看，脚本都是把 40 个订单原样返回，又自己心算去了。

在 Pi 里，工具可以另外声明输出的结构，脚本拿到的直接是对象，不用解析。

## 真 Pi 也会数错

最后这个坑，是把第 10 课的 `read` 放进脚本时踩到的。

5000 行的日志，问里面有多少行 ERROR。正确答案是 515。模型写的脚本很正常：

```js
const txt = await tools.read({ path: "app.log" });
const count = (txt.match(/^.*\bERROR\b.*$/gm) || []).length;
return String(count);
```

`gpt-5.4-mini` 跑了 10 次，10 次回答 95。

`read` 最多返回 50 KB，这份日志前 50 KB 是九百多行，里面正好 95 个。截断的提示附在末尾，直接调工具时模型会看见；在脚本里，它只是一行不含 ERROR 的文字，就这样被跳过了。脚本没报错，模型只拿到一个干干净净的 `95`。

真 Pi 1.12.0 一样。它把 `bash` 在脚本里的输出上限[放宽到了 1 MB](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/bash.ts#L24-L25)，`read` 却没有放宽，[返回的还是截断过的文字](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/core/tools/read.ts#L365)。让它打开 `codemode` 数同一份日志：

| | gpt-5.4-mini | Claude Haiku 5.5 |
| --- | ---: | ---: |
| 直接用 `read` | 0/3，输入约 43 万 token | 3/3，输入约 57 万 token |
| 真 Pi，`read` 加 `codemode` | **0/10** | 7/10 |
| mini-pi，脚本里的 `read` 也截断 | **0/10** | 8/10 |
| mini-pi，脚本里的 `read` 不截断 | 10/10 | 10/10 |

第 10 课设上限，是为了不让内容挤满上下文。脚本里的内容根本不进上下文，**这个上限省不下上下文，只会把内容截丢**。

改动很小。`readTool` 本来就能传上限，给脚本用的那份传个大的：

```ts
export const SCRIPT_LIMITS = { maxLines: Infinity, maxBytes: 1024 * 1024 };
codemodeTool([readTool(cwd, SCRIPT_LIMITS)], { executeTools });
```

超过 1 MB 还是会截断，同样的错还会发生，只是更难碰上。更稳的做法是截断时让脚本直接报错，我没有做。

直接用 `read` 的那一行也值得看：两个模型都把五千行全读进了上下文，花了四五十万 token，小模型还是数错。这种问题最好的工具是一条 `grep -c ERROR app.log`。有 `bash` 时，很多事不需要 code mode；它最有用的地方，是那些没有命令行可用的工具，比如公司内部的接口。

这二十三课里，`mini-pi` 每一处都是坏了再修的。可是把它们拼在一起，放到真任务上，离真 Pi 还有多远？下一课来考一次。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/23-code-mode.ts            # 离线：恶意脚本的几种下场、启动要多久
node --test src/codemode.test.ts

# 加上真 Pi 的 QuickJS，目录的准备见第 10 课
PI_DIR=/tmp/real-pi node lessons/23-code-mode.ts

# 省多少、对多少。10 是每组次数，后面可以只选“三”到“六”中的几节
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 PI_DIR=/tmp/real-pi node lessons/23-code-mode.ts 10 三四
```

恶意脚本都是无害的版本：读的是假密钥，网络请求发给脚本自己起的本地服务，发的信号是只检查、不打断的 0 号。全部实验跑完要十几分钟。“直接用 `read` 数日志”一次就要几十万 token，所以每个模型只跑 3 次，跑之前先看看价格。

模型都经过本地网关，数字来自 2026-12-28。代码在 `src/codemode.ts`。

## 参考资料

- Pi 1.12.0，[`packages/codemode/README.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/codemode/README.md)：QuickJS 沙箱里有什么、没有什么。
- Pi 1.12.0，[`docs/codemode.md`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/codemode.md)：编码助手里的用法，各工具在脚本里返回什么。
- Pi 1.12.0，[`durable/src/codemode/codemode.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/durable/src/codemode/codemode.ts#L1-L45)：脚本怎样从崩溃里恢复。
- Node.js，[VM](https://nodejs.org/api/vm.html) 与 [Permission Model](https://nodejs.org/api/permissions.html)：两份文档都写明了自己不能防恶意代码。
