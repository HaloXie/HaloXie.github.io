---
title: "搜到工具就加进列表，前面的缓存全作废，事还漏办了"
description: "接上两百多个工具，说一句“你好”就要几万 token；怎样用到再加载，又不毁掉提示词缓存，以及各家接口分别能做到哪一步"
date: 2026-12-28 20:35:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
translation_status: pending
page_id: pi-tools-on-demand
permalink: /learn/build-pi-agent/pi-tools-on-demand/
categories: [AI]
tags: [ai-agent, pi, tool-search]
image:
  path: /assets/img/pi-tools-on-demand/cover.webp
  alt: "厨师的台面上只有几件厨具，背后是一整面墙的小抽屉，帮手站在梯子上，只取出一把打蛋器递过来"
toc: true
---

给 Agent 接上 12 个外部服务，GitHub、Jira、Slack、日历这些，每个服务 20 个工具，一共 240 个。然后对它说一句“你好”。

Claude Haiku 5.5 这次请求的输入是 59282 token，Gemini 4 Hydrogen 是 42158。`gpt-5.4-mini` 没有回答，接口直接拒绝了：

```text
Invalid 'tools': array too long. Expected an array with maximum length 128, but got an array with length 240 instead.
```

工具都是我造的，不会碰到真的服务。名字、说明和参数照着真的写，每个转成 JSON 后中位数 639 个字符；GitHub 官方 [MCP 服务](/learn/agent-zero-to-one/mcp-for-agent-tools/)的 166 个工具定义，中位数是 718。

模型没有记忆，工具的说明要跟着每次请求重新发一遍。所以这笔钱不是付一次，是每次请求都付。

## 全带上，到底亏在哪里

我准备了 20 件事，比如“pay_555 这笔付款，客户要求退 20 美元”，每件都是新对话，只办一次。调对工具、参数里有该有的内容，才算办对：

| 模型 | 做法 | 办对 | 请求次数 | 输入 token |
| --- | --- | ---: | ---: | ---: |
| gpt-5.4-mini | 带 20 个 | 20/20 | 2 | 4842 |
| | 带 120 个 | 20/20 | 2 | 26892 |
| Claude Haiku 5.5 | 带 20 个 | 20/20 | 2 | 11316 |
| | 带 240 个 | 20/20 | 5 | 297544 |
| Gemini 4 Hydrogen | 带 20 个 | 20/20 | 2 | 7907 |
| | 带 240 个 | 20/20 | 2 | 84583 |

次数和 token 是一件事的中位数。

我本来以为工具一多，模型就会选错。Anthropic 的文档也说，超过 30 到 50 个，[选对的能力会下降](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)。这 20 件事上没有出现，三个模型全对。每件事都说得很清楚，换成含糊的要求会怎样，我没有测。

亏的是 token：Haiku 办一件小事，花了将近 30 万。

那提示词缓存呢？两次请求的开头如果一模一样，接口可以不用重新算那一段，按便宜的价格收。`gpt-5.4-mini` 命中的部分[只收一折](https://developers.openai.com/api/docs/models/gpt-5.4-mini)。工具列表每次都一样，正好能命中。后面会看到，缓存一直热着的时候，全带上其实不贵。

全带上躲不开的是另外几样：第一次请求没有缓存，缓存过一阵会失效；命中了也照样占窗口；还有那条 128 个的上限。

## 最直接的改法

办一件事只用得上一两个工具。那就先只给一个搜索工具，搜到什么，再把它加进 `tools` 列表。去掉找不到时的处理，就是这几行：

```ts
execute: async ({ query }) => {
  const found = searchTools(tools, query, 5).filter((tool) => !list.includes(tool));
  list.push(...found);
  return { content: `已加载：${found.map((tool) => tool.name).join("、")}` };
},
```

循环每次请求都读这个列表，所以下一次请求就带上了新工具。

只看工具，省得很漂亮。可是 Agent 的对话不止有工具，前面往往还有很长的历史。我放了一段大约一万 token 的旧对话，先把同一个请求发到命中缓存，再改一处，看还能命中多少：

| 改了什么 | 原来有 10 个工具 | 原来有 100 个工具 |
| --- | ---: | ---: |
| 不改，只在最后多一句话 | 11520 / 11661 | 21760 / 21921 |
| 3 个工具加在列表末尾 | **0** / 11976 | **12800** / 22449 |
| 3 个工具加在列表开头 | **0** / 11997 | **0** / 22448 |
| 工具一个不少，倒过来排 | **0** / 11672 | **0** / 22122 |
| 3 个工具的定义写进最后一条消息 | 11520 / 12088 | 21760 / 22347 |

格式是“命中 / 总数”，模型是 `gpt-5.4-mini`。每种跑了 3 次，表里各取一次；3 次里命中的有无都一致，只是具体数字差一点。

加在末尾，看起来前面什么都没动，为什么也会丢？

缓存认的是从头开始的一段，中间有一处不同，后面就全不算。而在模型眼里，工具排在对话前面。Anthropic 的文档写得很清楚，顺序是 [`tools`、`system`、`messages`](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)，改工具定义，三段缓存都作废。

OpenAI 的文档说，改工具的内容或顺序[会影响命中](https://developers.openai.com/api/docs/guides/prompt-caching)，配图里工具也画在对话前面。上表对得上：100 个工具那一列，加在末尾还能命中一万多，差不多就是原来那 100 个工具，后面的历史全丢了。10 个工具那一列连这一段也没剩下，我猜是太短，还没到能单独命中的长度。

**往工具列表末尾加一个工具，等于在整段对话的前面插了一段话。** 对话越长，这一下越贵。

## 贵还不是最糟的

接着办六件事，每件要用不同服务的工具，都在同一个对话里，前面仍是那段旧历史。`gpt-5.4-mini` 每种做法跑 6 次，后三列是中位数：

| 做法 | 六件里办对几件 | 请求 | 命中缓存 | 没命中 |
| --- | --- | ---: | ---: | ---: |
| 带 120 个工具 | 6、6、6、6、6、6 | 13 | 308736 | 2030 |
| 搜到后加进列表 | **4、5、4、6、2、4** | 16 | 132352 | **48073** |
| 搜到后用 `call_tool`（下一节） | 6、6、6、6、6、6 | 18 | 228736 | 7078 |

第二种，其中一次对话里每个请求没命中的 token 是这样的：

```text
129 11027 209 117 11694 105 144 12185 225 150 473 150 308 86 10935 136
```

每加载一次，就有一万多 token 从头算。

我没想到的是它还漏办。看记录，它不搜了。前两件事加载过 Jira 和 Slack 的工具，到第三件要退款，它一次都没搜，直接回答：“我这边没有可直接办理退款的工具权限。”搜索工具就在列表里，说明里也写着“还有很多工具没有列出来”。

更糟的是拿手里的工具凑合。让它在维护期间关掉告警，它建了一张 Jira 工单，标题是“数据库维护期间静默 service=db 告警”，然后说“已创建静默告警任务”。告警到时候照样会响。

我猜是因为列表里有了几个具体的工具，它就把这当成了全部。这个系列一直对照的编程 Agent Pi，源码里有一句相近的话：新增工具时如果不特意说明，[模型会把最新的一批当成完整的工具集](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/openai-responses-shared.ts#L177-L187)，不过它说的是移除过工具以后。

小模型最明显，但不是只有它会漏。同样六件事，也是搜到后加进列表，各跑 3 次：Claude Haiku 5.5 办对 5、6、6 件，Gemini 4 Hydrogen 三次都是六件。Haiku 漏的也是那笔退款，毛病却不一样：它搜了六次，最后只调了查退款的两个工具，钱没有退。它只漏过这一次，换成 `call_tool` 的 3 次都办对六件，次数太少，不能说是加进列表造成的。

回头看第一行：全带上，没命中的只有 2030，比哪种都少。命中部分按一折算，三种做法分别相当于约 3.3 万、6.1 万和 3.0 万 token。**缓存一直热着时，按需加载省不了多少钱；加载的方式不对，反而要贵一倍。** 这里全带上的只有 120 个，接口不收更多；工具再多，差距会拉开。

## 列表不动，工具写在对话里

前面测缓存的那张表已经给了出路：把定义写进最后一条消息，前面的缓存一点没丢。

我们跟着 Pi 自己写的 `mini-pi` 就这样做。`tools` 里从头到尾只有两个工具，`tool_search` 把查到的定义当作结果返回，`call_tool` 照着定义去调用：

```text
tool_search({ query: "stripe create refund" })
→ {"name":"stripe__create_refund","description":"…","parameters":{…}}
call_tool({ name: "stripe__create_refund", arguments: { payment: "pay_555", amount: 2000 } })
```

对话只往后长，前面一个字不变。说一句“你好”，三个模型的输入是 297、671、292 token。那 20 件事，工具换成全部 240 个：

| 模型 | 办对 | 请求次数 | 输入 token | 全带上时 |
| --- | ---: | ---: | ---: | ---: |
| gpt-5.4-mini | 18/20 | 3 | 2593 | 26892（120 个） |
| Claude Haiku 5.5 | 20/20 | 5 | 8915 | 297544 |
| Gemini 4 Hydrogen | 20/20 | 3 | 3067 | 84583 |

代价是 `gpt-5.4-mini` 和 Gemini 要多一次请求，小模型还错了两件，都错在搜索上，后面说。

还丢了一样东西。正常调用时，接口认识每个工具的参数，有的还能强制模型按格式写。包进 `call_tool` 以后，接口只看到“一个对象”，里面写成什么样它都不管。校验全靠自己：

```ts
execute: async ({ name, arguments: args }, { toolCallId, signal, onUpdate }) => {
  // 正常的调用由接口去掉 functions. 这个前缀，包在参数里它就不管了，gpt-5.4-mini 时常带着
  const tool = tools.find((candidate) => candidate.name === name.replace(/^functions\./, ""));
  if (!tool) throw new Error(`没有 ${name} 这个工具。先用 tool_search 查到完整的名字`);
  const problems = validate(tool.parameters, args);
  if (problems.length > 0) throw new Error(`${tool.name} 没有执行，arguments 不对：\n${problems.join("\n")}\n它的定义：${definition(tool)}`);
  const { results, terminate } = await executeTools([{ type: "toolCall", id: toolCallId, name: tool.name, arguments: args }], tools, …, signal);
```

我原以为参数会错得更多，结果三个模型在这 60 件事里，一条报错都没有。意外出在名字上：第一版跑 20 件事，有 4 次 `gpt-5.4-mini` 把名字写成 `functions.jira__create_worklog`。工具在 OpenAI 模型内部大概就带着这个前缀，平时由接口去掉，这是我的推断。去掉它，就不用多跑一次请求。

最后一行仍然走执行器，和[第 23 课](/learn/build-pi-agent/pi-code-mode/)的脚本是同一个道理：[第 07 课](/learn/build-pi-agent/pi-tool-validation-hooks/)的审批钩子看到的是 `stripe__create_refund`，不是 `call_tool`，“退款要先问我”照样拦得住。

还有一处容易漏：循环只看得见 `call_tool`，不知道里面那个工具能不能并行。所以只要 240 个里有一个标了 `sequential`，`call_tool` 就整个按顺序来。

## 搜不到，等于没有

工具不在眼前，搜索就成了唯一的入口。

我给 20 件事各写了一条英文关键词和一条中文关键词，看要找的工具在不在前 5 个里：

| | 英文 | 中文 |
| --- | ---: | ---: |
| mini-pi | 16/20 | 1/20 |
| 真 Pi 1.12.0 | 16/20 | **0/20** |

Pi 早先的版本只认 ASCII 字母和数字，中文、日文什么都搜不到，后来[改成了按词切分](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L620)，“搜索记录”能拆成“搜索”和“记录”。切分是对的，但它解决的是工具说明也用中文写的情况。说明是英文，“退款”拆得再好，也对不上 `refund`。

好在写关键词的是模型，告诉它一声就行。`tool_search` 的说明里有一句“工具的说明大多是英文，用英文关键词”。去掉这句，`gpt-5.4-mini` 搜 27 次，16 次用了中文，第一次就搜到的从 18 件降到 12 件。

另一个坑是名字的分量。Pi 有一版，搜 `peekaboo app`，真正叫 `mcp__peekaboo__app` 的工具[排在第 14](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/CHANGELOG.md#L619)，前面都是说明里提到过它的。现在，名字里出现一次，[比说明里出现多少次都重](https://github.com/earendil-works/pi/blob/v1.12.0/packages/codemode/src/ranking.ts#L80-L84)。`mini-pi` 照着做了：先比命中了几个词，再比分数，名字里的词算四倍。

剩下的错，关键词救不了。“和 ct_7 刚通完电话，记下来”，要用的是 HubSpot 的通话记录，`gpt-5.4-mini` 搜的是“note taking record reminder”，找到 Slack 的提醒，就用了。它不知道有 HubSpot 这个服务。Pi 会在系统提示词里给每个 MCP 服务[留一行简介](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/mcp.md#control-tool-exposure)，就是补这个缺口，和[第 17 课](/learn/build-pi-agent/pi-skills-on-demand/)只列 Skill 的简介是同一个办法。`mini-pi` 没有做。

## Pi 怎么做：看接口让不让

Pi 的 `tool_search` 用的是“加载”：搜到的工具[变成真正的工具](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/src/extensions/tool-search/tool.ts#L51-L84)，下一次请求可以直接调用。这样接口还认识参数，不用包一层。

那缓存呢？Pi 在对话里记下“从这里起多了这些工具”，再按各家接口能接受的样子发出去。我让它对同一段对话生成四份请求，只看不发，对话开始时有 `read`，中间加了 `create_issue`：

| 模型 | `tools` 列表里 | `create_issue` 在哪里 |
| --- | --- | --- |
| Claude Haiku 5.5 | `read` 和一个占位工具 | 对话中间，`tool_addition` |
| gpt-5.6-luna | 没有这个字段 | 对话中间，`additional_tools` |
| Kimi K3 | `read` | 对话中间，一条带工具的系统消息 |
| gpt-5.4-mini | `read`、`create_issue` | **还是加进了列表** |

前三种，列表都不变，加载不影响前面的缓存。每一种都有自己的讲究：

- Claude 那个占位工具叫 `__pi_deferred_placeholder__`，永远不会被调用。源码注释说，中途加工具时，Anthropic 会在提示词前面悄悄多放一段内容；第一次请求就带上占位工具，这段内容从一开始就在，[后面才不会突然冒出来](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/anthropic-messages.ts#L217-L229)。注释写着“实测：没有它就完全不命中”。
- OpenAI 的 `additional_tools` 只能加，不能删。所以 Pi 移除工具时，只能[用一句话告诉模型别再用了](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/api/openai-responses-shared.ts#L189-L191)，真调了就在执行时报错。
- Kimi 也只能加。一旦移除过工具，Pi 就把到那时为止的工具[重新放回列表一次](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/src/utils/transcript.ts#L242-L264)，缓存丢这一次，后面再加的还接在对话里。

`gpt-5.4-mini` 走的是退路。OpenAI 的文档说它支持在对话里加载工具，Pi 却从 GPT-5.6 才开始用：更早的模型会给这样加载的工具[另加一层名字](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/catalog/families/openai.ts#L60-L64)，重放历史时不带上就报错。我直接发请求试了一次，果然是 400：`Missing namespace for function_call`。

退路就是前面那种坏改法，真 Pi 上也一样。让它用 `gpt-5.4-mini` 打开 `tool_search`，一句话交代三件事，其中一次的请求是这样的，格式是“命中/总数”，`|` 表示刚加载过工具：

```text
0/887 | 0/2405 2304/2467 2432/2539 | 0/3972 3840/4045
```

每加载一次，下一个请求就从 0 开始。

事情办得也不稳。跑了 6 次，三件里分别办对 1、0、2、3、2、3 件；同一句话交给 `mini-pi` 的 `call_tool`，是 3、3、3、3、3、2 件。看另外几次的记录，它常把三件事的关键词塞进一次搜索，加载回来的有“修改退款”，没有“新建退款”，它就拿“修改退款”去退，然后报告办完了。两边的系统提示词不一样，搜索返回的数量也不一样，所以这组数只能说明 Pi 在小模型上会这样，不能说明哪种办法更好。

另外三种是否真的保住了缓存，我没能验证。我用的网关对别的模型报的命中数不可信：有的一直是 0，有的换了全新的内容也说命中。所以这一节只说 Pi 发了什么，“不影响缓存”依据的是文档和 Pi 的注释。本课所有缓存数字都来自 `gpt-5.4-mini`，它的数字对得上文档：没发过的内容是 0，命中的都是 128 的倍数。

## 该用哪一种

- 工具不到二三十个，全带上，别折腾。缓存会照顾它。
- 工具很多，接口又支持在对话里加，用接口的办法，参数还有接口帮着管。
- 要接很多家模型，或者接口不支持，用 `call_tool`，哪家都能跑。
- 一件事要连着调几十次，用第 23 课的脚本，它里面的 `searchTools` 解决的是同一个查找问题。

不管哪种，都别去动已经发出去的开头。新东西接在后面，旧的就还有用。

## 自己跑一遍

在 `examples/build-pi-agent` 目录：

```bash
node lessons/26-tools-on-demand.ts           # 离线：搜索的好坏、真 Pi 对四个模型各发什么
node --test src/tool-search.test.ts

# 加上真 Pi 的搜索，目录的准备见第 10 课
PI_DIR=/tmp/real-pi node lessons/26-tools-on-demand.ts

# 三：带着多少 token；四：20 件事；五：改一处丢多少缓存；六：接连办六件事；七：真 Pi
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=模型一,模型二 node lessons/26-tools-on-demand.ts 三四
LLM_BASE_URL=... LLM_API_KEY=... LLM_MODELS=gpt-5.4-mini PI_DIR=/tmp/real-pi node lessons/26-tools-on-demand.ts 五六七 3
```

最后的数字是每组次数。命令里“四”带 240 个工具的那一组，Haiku 跑完 20 件事要几百万输入 token，先看看价格。“五”和“六”要求接口如实返回 `cached_tokens`，而且请求总落到同一个账号；脚本会带上 `prompt_cache_key`，不带的话，请求可能被分到没有缓存的机器上，数字忽高忽低。

假工具不管收到什么都说成功，所以办错了模型自己看不出来；真的服务多半会报错，它有机会改。模型都经过本地网关，数字来自 2026-12-28。代码在 `src/tool-search.ts`，`src/cli.ts` 还没有接上它。

## 参考资料

- OpenAI，[Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) 与 [Tool search](https://developers.openai.com/api/docs/guides/tools-tool-search)：什么会影响命中，怎样在对话中间加工具。
- Anthropic，[Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)、[Mid-conversation tool changes](https://platform.claude.com/docs/en/build-with-claude/mid-conversation-system-messages) 与 [Tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)：缓存的顺序，以及 `tool_addition`。
- Pi 1.12.0，[Dynamic Tool Loading](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/extensions.md#dynamic-tool-loading)：扩展怎样在运行中加工具。
- Pi 1.12.0，[System Messages](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md#system-messages)：各家接口分别怎样表示工具变化。
- Pi 1.12.0，[`codemode/src/ranking.ts`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/codemode/src/ranking.ts)：搜索怎样排序。
- GitHub，[github-mcp-server](https://github.com/github/github-mcp-server/tree/main/pkg/github/__toolsnaps__)：用来对照长度的 166 个工具定义。
