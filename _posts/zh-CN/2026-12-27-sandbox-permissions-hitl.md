---
title: "Sandbox、权限、预算和 Human-in-the-loop：边界要画在程序里"
description: "给 Agent 一个能跑代码的工具，再试着读文件、联网、起子进程和写死循环，看每一种越界被哪一层挡住"
date: 2026-12-27 10:30:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: sandbox-permissions-hitl
permalink: /learn/agent-zero-to-one/sandbox-permissions-hitl/
categories: [AI]
tags: [ai-agent, sandbox, permissions, human-in-the-loop, security]
image:
  path: /assets/img/sandbox-permissions-hitl/cover.webp
  alt: "玩具挖掘机在结实的沙箱里干活，钥匙、手机和网线都放在沙箱外面"
toc: true
---

研究助手需要算一点东西，例如对比几组耗时。最方便的办法是给它一个 `run_script` 工具，让它自己写段代码来跑。

这个工具的权限有多大？如果直接在你的程序里执行，它的权限就和你的程序一样大：能读家目录里的密钥，能联网，能删文件。系统提示里写“请不要访问无关文件”，上一课已经看到这类话有多大用。

**边界要由操作系统、运行时和程序来画，模型想越过去也越不过去。**

## 五段代码，五种结果

我用同一个 `run_script` 跑了五段代码：

```text
正常计算：输出 1,2,3
读家目录：被拒绝，缺少 FileSystemRead 权限
联网：被拒绝，缺少 Net 权限
起子进程：被拒绝，缺少 ChildProcess 权限
死循环：被终止（timeout）
```

正常的活照样能干，另外四种都失败了。拒绝它们的是 Node 运行时，不是模型的判断，换个说法求情也没有用。

实现只有一行关键的启动命令：

```ts
const child = spawn(
  process.execPath,
  ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, "--max-old-space-size=128", file],
  { cwd: dir, env: {}, timeout: timeoutMs, killSignal: "SIGKILL" },
);
```

每个参数对应一条边界：

| 参数 | 限制什么 |
| --- | --- |
| `--permission` | 打开 Node 的权限模型，默认什么都不许 |
| `--allow-fs-read` / `--allow-fs-write` | 只能读写一个新建的临时目录 |
| 没有写 `--allow-net`、`--allow-child-process` | 不能联网，不能启动别的程序 |
| `env: {}` | 看不到父进程的环境变量，那里往往有密钥 |
| `timeout` + `SIGKILL` | 跑太久就强制结束 |

`env: {}` 最容易漏。子进程默认会继承全部环境变量，前面几道锁都装好了，密钥却放在桌上。

## 这个沙箱挡得住什么

要说清楚：**Node 的权限模型挡得住失手，挡不住蓄意的攻击。** 官方文档把它比作安全带，明确说它不能防范恶意代码。比如发送进程信号就不在限制范围内，沙箱里的代码能给启动它的父进程发信号。

版本也要核对。`--allow-net` 从 Node 25 才有，在更早的版本上打开 `--permission`，文件读写受限了，联网却完全不受影响，还不会有任何提示。所以示例脚本检测到低版本会直接报错，不肯运行。

| 你要跑的代码 | 该用什么 |
| --- | --- |
| 自己的 Agent 写的小计算 | 上面这种受限子进程 |
| 模型读过外部内容之后写的代码 | 容器，关掉网络，不挂载真实目录 |
| 用户上传的、来历不明的代码 | 虚拟机级别的隔离，例如 microVM 或专门的沙箱服务 |

上线前，要自己试着越界。测联网限制时，我先启动一个真实的本地服务，确认沙箱外能连上，再从沙箱里连，断言服务一次请求都没有收到。只看到一句“连接失败”是不够的：我第一版测试连的端口恰好被 `fetch` 自己禁用了，不开沙箱也会失败，测试通过却什么都没证明。

## 预算也是一种权限

Agent 不越权，也可能把钱花光。给每次运行定一个预算，任何一项用完就停：

```ts
exhausted(): "turns" | "tokens" | "time" | undefined {
  if (this.turns >= this.limits.turns) return "turns";
  if (this.tokens >= this.limits.tokens) return "tokens";
  if (performance.now() - this.#started >= this.limits.ms) return "time";
  return undefined;
}
```

返回具体是哪一项用完了，而不是一个 `true`，用户才知道是该缩小问题，还是该多等一会儿。

三项都要有。只限轮数，一轮读进几十万 token 也算一轮；只限 token，一个卡住的请求可以挂一整夜。

`exhausted()` 只在两轮之间检查，打断不了正在等的那个请求。所以时间上限还要同时做成一个信号，`AbortSignal.timeout(limits.ms)`，传给正在跑的 Agent，到点就中断。

## 人放在哪里

Human-in-the-loop 就是让人参与决定。前面几层把能自动判断的都判断完，剩下的才轮到人：

1. **权限**：根本做不到的，不用问。
2. **策略**：明确允许的只读动作，直接放行。
3. **人**：不可逆、别人会看到、花钱的动作，看过具体内容再批。

次序不能反。先让人把关一切，人很快会麻木；第 10 课说过，每一步都弹窗，等于没有弹窗。

等人批准时，任务可能要停几分钟，也可能停一整天。所以要把状态存下来，等批准了再接着跑，别让进程一直开着等。第 26 课的事件日志正好能做到。

还要写明**没人回应时怎么办**。默认应该是不执行，任务标成“等待确认”。超时自动放行的审批，相当于没有审批。

## 一张图记住四层

```text
模型想做的事
  → 工具集：有没有这个工具
  → 策略和人：这一次、这份内容，准不准
  → 沙箱：就算执行了，能碰到什么
  → 预算：总共能花多少
真正发生的事
```

每一层都假设前一层会失守。工具集和策略没拦住，还有沙箱；沙箱没想到的，预算兜底。

边界画好了，可是 Agent 在边界之内做得好不好？下一课记录它的每一步，再用一组固定的题反复考它。

## 参考资料

- [Node.js：Permission Model](https://nodejs.org/api/permissions.html)：各项权限开关，以及“不防恶意代码”的说明。
- [本课代码](https://github.com/HaloXie/HaloXie.github.io/blob/master/examples/agent-zero-to-one/src/sandbox.ts)：`src/sandbox.ts` 与对应的越界测试 `src/sandbox.test.ts`。
