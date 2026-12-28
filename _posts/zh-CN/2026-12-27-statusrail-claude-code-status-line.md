---
title: "statusrail：我给 Claude Code 写了一个状态栏"
description: "用 Claude Code 跑长任务时，离自动压缩还有多远、subagent 花了多少、数字还在不在动，都得自己去查。statusrail 是一个现成的状态栏程序，把这三件事放在输入框下面，布局和阈值都在一个配置文件里。"
date: 2026-12-27 11:45:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
image:
  path: /assets/img/statusrail-claude-code-status-line/cover.webp
  alt: 空白的工作窗口下方有一条醒目的状态栏，依次是接近告警区的油量表、一叠硬币和三个仍在转动的齿轮
page_id: statusrail-claude-code-status-line
permalink: /posts/general/statusrail-claude-code-status-line/
categories: [Tools]
tags: [statusrail, claude-code, status-line, subagent, rust, agent]
translation_status: pending
toc: true
---

用 Claude Code 跑长任务时，我总想随时知道三件事：

1. **上下文还剩多少。** 快满时 Claude Code 会自动压缩对话，压缩会丢细节。我想提前知道，自己挑个合适的时机压。
2. **花了多少。** 这一轮、这个会话、今天一共多少钱；派出去的 subagent（主会话派去干活的子 agent）又用了多少 token。
3. **现在还在不在花。** 主会话把活交给 subagent 之后，自己停在那里等。我测过一次：subagent 独自干活的 425 秒里，状态栏一次都没有重绘，成本那一栏一直停在原来的数上。

上下文可以敲 `/context` 查，但我想要的是不用问、抬眼就能看到。

Claude Code 给这类信息留了位置：输入框下面的[状态栏](https://code.claude.com/docs/en/statusline)。Claude Code 每次把当前会话的数据传给你指定的脚本，脚本打印什么，状态栏就显示什么。官方文档里有十几行的 bash、Python 示例，显示模型名和上下文百分比足够了。要把上面三件事都显示对，脚本要处理的细节就多了。

**[statusrail](https://github.com/cognirail/statusrail) 是我写的一个现成的状态栏程序：上下文快到自动压缩时提前提醒，subagent 的 token 和成本都算进去，subagent 干活时数字也在更新。**

它用 Rust 写成，MIT 许可，本文介绍的是 0.1.2 版。布局和告警阈值都放在一个配置文件里，可以当 Claude Code 插件装。想先试的话，直接看[安装](#六安装)；它做不到的事，单独写在[第五节](#五现在还不能指望它什么)。

## 一、它显示什么

默认两行：

![状态栏的三种状态：1M 模型用到 168K 时进度条为绿色，312K 时变黄并提示 ⚠ compact，372K 时变红并提示 /compact，进度条上有一道竖线标出自动压缩窗口的终点；每种状态的第二行依次为模型、主 agent 与 subagent 的 token、5 小时和 7 天额度、会话与本轮成本、今日成本](/assets/img/statusrail-claude-code-status-line/statusline-states.webp)
_截图：statusrail 的实际输出，数据是演示用的。_

| 组件 | 显示什么 |
| --- | --- |
| 项目 | 目录名和 git 分支，有未提交的改动时带 `*` |
| 上下文 | 进度条、百分比、已用和模型上限；快到自动压缩时提示 `⚠ compact` 或 `⛔ /compact` |
| 时长、任务 | 会话已经跑了多久；任务清单完成了几项 |
| 模型 | 模型名和推理强度 |
| token | 主 agent 用了多少，所有 subagent 一共用了多少 |
| 额度 | 5 小时和 7 天额度的用量与重置时间（订阅用户才有这项数据） |
| 成本 | `Σ` 本次会话，`Δ` 从你最近一次提问算起，`💰` 今天所有会话合计 |

没有内容的组件不占位置。显示哪些、排在哪一行、什么顺序，都可以改。

## 二、这三件事是怎么算的

这一节讲 Claude Code 实际怎么做、statusrail 怎么取数。只想用的话可以直接跳到[安装](#六安装)。

### 上下文：读数看模型上限，提醒看自动压缩

Claude Code 的自动压缩（auto-compact）会把前面的对话压成摘要，腾出空间继续干活。它在哪条线触发，[官方文档](https://code.claude.com/docs/en/model-config#compaction-near-400k-on-a-1m-model)是这样写的：原生 1M 窗口的模型，自动压缩窗口默认是 `auto`，目前等于 400K，实际在大约 36.7 万 token 时压缩（2026 年 12 月 24 日查证）。模型上限是 100 万，但平时用不到一半就会被压缩。

所以这里有两个数：模型最多能装多少，和到哪里会被压缩。

| 上下文里的 token | 占模型上限 1M | 占自动压缩窗口 400K | 状态栏 |
| --- | --- | --- | --- |
| 8.8 万 | 9% | 22% | 绿色 |
| 30 万 | 30% | 75% | 变黄，`⚠ compact` |
| 36 万 | 36% | 90% | 变红，`⛔ /compact` |
| 约 36.7 万 | 37% | 92% | Claude Code 自动压缩 |

只看模型上限的话，进度条走到三成多，对话就被压缩了，事先没有任何提示。

**进度条和数字按模型上限显示，什么时候提醒按自动压缩窗口判断。**

第一版只做到这里，用起来马上觉得不对：进度条才走了三分之一就变红，却看不出为什么。0.1.1 在进度条上加了一道竖线 `┃`，标出自动压缩窗口到哪里为止。现在是走到竖线附近才变黄、变红，一眼就能看懂。

Claude Code 传给状态栏的 `context_window.used_percentage`，从 v2.1.336 起是按自动压缩窗口算的，关掉自动压缩时按模型窗口算（见[状态栏文档](https://code.claude.com/docs/en/statusline#context-window-fields)）。statusrail 拿它跟两档阈值比：默认 75% 提醒、90% 告警，也可以写 token 数（比如 `300000` 或 `"300K"`）。你用 `/autocompact` 改过窗口，或者关掉了自动压缩，提醒的位置会跟着变，不用改 statusrail 的配置。

### subagent：成本已经含了，token 要自己数

派 subagent 多的时候，大部分 token 是它们花的。但 Claude Code 传给状态栏的数据里，没有按 subagent 拆开的用量（同样查证于 12 月 24 日的文档）。

**成本可以直接用 Claude Code 给的数，它已经包含 subagent；token 要自己从会话记录里数，而且每条消息只能数一次。**

先说成本。文档只说 `cost.total_cost_usd` 是按标价在本地估算的会话成本，可能和账单不一样，没说含不含 subagent。我在一个正在跑 subagent 的会话里采了 13 个点，把这个字段和自己按会话记录算的成本做了对比：用它除以“主会话加全部 subagent”的成本，比值在 0.997 到 1.013 之间；除以“只算主会话”的成本，比值在 2.1 到 2.9 之间。这是一个会话的实测，不是官方承诺。

再说 token。Claude Code 把每个会话的记录（transcript）存在本机，主会话一个文件，每个 subagent 各一个。直接把这些文件里的用量加起来会多算，我在自己的记录里看到两种重复：

- 同一条 API 消息会被写成好几行，每行都带着同一份用量。
- 从主会话分叉出去的 subagent，它的文件开头是一份主会话消息的副本。

statusrail 按消息 id 去重，主会话和所有 subagent 的文件放在一起看，每条消息只数一次。我另写了一套 jq 加 awk 的算法当对照，拿 3 个真实会话核对输入、输出、缓存写入、缓存读取四类 token，逐项差值都是 0。其中最大的一个会话有 37 个 subagent 文件。

会话记录很大时，statusrail 不会在一次渲染里读完，而是每次接着上回的位置往下读，没读完时数字后面带一个 `…`。

### 刷新：subagent 干活时也在更新

Claude Code 只在主会话有事件时重新运行状态栏脚本。[文档](https://code.claude.com/docs/en/statusline#how-status-lines-work)里也写了：主会话空闲时，比如在等后台 subagent，可能就没有事件来触发重绘了。开头那 425 秒就是这么来的。

文档给的办法是在 `statusLine` 里设 `refreshInterval`，让 Claude Code 按固定秒数再跑一遍脚本。`statusrail setup` 写入配置时会带上它，默认 5 秒，可以改。

每 5 秒跑一次，脚本本身就不能慢。文档里还有一条：下次刷新触发时，如果上一次脚本还没跑完，Claude Code 会直接取消它。

**想让状态栏在 subagent 干活时也更新，就得定时重算；定时重算，每次渲染就得足够快。**

我拿自己之前写的 bash 状态栏脚本做对照。它有 564 行，其中 42 行调用了 jq，每次调用都要多起一个进程：

| 测量时机 | bash 加 jq 的脚本 | statusrail | 倍数 |
| --- | --- | --- | --- |
| 机器空闲 | 335.5 ms | 18.9 ms | 约 18 倍 |
| 机器在忙别的 | 881.2 ms | 46.4 ms | 约 19 倍 |

两次都是 12 月 24 日在同一台 Mac 上测的：同一份输入，两边交替跑 7 轮，每轮各渲染 10 次取平均，再取 7 轮的中位数。statusrail 的耗时里包含两次 `git` 调用和我自己加的三个自定义组件。绝对值随机器负载变化很大，倍数比较稳定。

## 三、怎么调：一个配置文件，或者拖一拖

显示哪些组件、排在第几行、什么顺序、告警阈值，都在 `~/.config/statusrail/config.toml` 里：

```toml
lines = [
  ["project", "context", "duration", "tasks"],
  ["model", "tokens", "limits", "spend", "integrations"],
]

[context]
warn = "75%"      # 占自动压缩窗口的比例，也可以写 token 数
danger = "90%"
```

不想手写，可以运行 `statusrail configure`。它在本机打开一个配置页，后台服务只监听回环地址。在页面里可以拖动组件、改阈值，上方实时预览，点保存才写文件。页面有中文和英文，跟随浏览器语言。

![配置页的中文界面：顶部是状态栏预览，左侧把组件分三行排列并可拖动，下方是未使用的组件，右侧是刷新间隔、分隔符和上下文告警阈值](/assets/img/statusrail-claude-code-status-line/configure-page.webp)
_截图：`statusrail configure` 的中文界面，配置是演示用的。_

配置写坏了，状态栏不会消失：它用默认值继续渲染，并在栏里提示配置有问题。`statusrail check` 可以单独检查这个文件。

## 四、加你自己的组件

内置组件不够用时，有两种办法往状态栏里加东西，都写在同一个配置文件里：

- **自己的组件。** 写一条 shell 命令，输出的第一行就显示在状态栏上。可以设缓存秒数和超时，也可以设成某个路径存在时才显示。比如显示当前的 Kubernetes 集群，只在 `~/.kube/config` 存在时出现。
- **其他工具的组件。** 有些组件依赖别的工具，装了才用得上。statusrail 检测到对应的工具已经安装，才显示这类组件，没装就不占位置。目前支持的只有 [ponytail](https://github.com/DietrichGebert/ponytail) 一个。

```toml
[[custom]]
id = "k8s"
command = "kubectl config current-context"
when_path = "~/.kube/config"
ttl = 60
```

## 五、现在还不能指望它什么

- **只支持 macOS 和 Linux。** 两种系统都有 ARM64 和 x86-64 的预编译包。我自己日常用的是 macOS，配置页只在 Chromium 里验证过。
- **成本是估算，不是账单。** `Σ` 用的是 Claude Code 按标价估出来的数。“已包含 subagent”来自上面那一个会话的实测。agent team 的队友和 workflow 里的 agent，成本是不是实时计入，我还没验证。
- **配置页保存时会重写整个文件。** 你手写在 TOML 里的注释会丢。只用手改文件就没有这个问题。
- **它会读你的会话记录。** 只在本机读，用来数 token。statusrail 不读任何登录凭据，渲染时也不发网络请求；只有安装程序会联网，从 GitHub Releases 下载程序和它的 SHA-256。自定义组件是你自己写的命令，它会照着跑，联网的命令请自己加超时。

## 六、安装

最省事的是当插件装，在 Claude Code 里输入：

```text
/plugin marketplace add cognirail/statusrail
/plugin install statusrail@statusrail
```

重启 Claude Code，再运行 `/statusrail:setup`。之后用 `/statusrail:configure` 打开配置页。想让它自动更新，要到 `/plugin` 的 **Marketplaces** 里给它打开自动更新，Claude Code 对第三方来源默认是关的。

不想用插件，也可以在终端里装到 `~/.local/bin`：

```sh
curl -fsSL https://github.com/cognirail/statusrail/releases/latest/download/install.sh | sh
~/.local/bin/statusrail setup
```

以后要更新，再跑一遍上面的第一条命令。

`statusrail setup` 只改 `~/.claude/settings.json` 里的 `statusLine` 这一项，文件里的其他内容原样保留。想先看它要写什么，用 `statusrail setup --print`。卸载时先删掉这一项，再删插件或程序。

组件列表和全部配置项见[仓库的 README](https://github.com/cognirail/statusrail/blob/v0.1.2/README.md)。
