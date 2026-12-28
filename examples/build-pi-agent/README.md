# mini-pi

「从 0 到 1 实现 Pi Agent」系列的代码：从空目录写出一个能读文件、改代码、跑命令的编程 Agent。运行时只用 Node 自带模块，对照的是 Pi 1.12.0。

## 装好依赖

需要 Node 26 或更新的版本，它可以直接运行 TypeScript。

```bash
pnpm install
```

依赖只用于类型检查，以及课程脚本里和真 Pi 作对比。

## 当成命令行用

```bash
export LLM_BASE_URL=https://api.openai.com/v1   # 任意 OpenAI 兼容端点
export LLM_API_KEY=...
export LLM_MODEL=gpt-5.4-mini

node src/cli.ts                                 # 交互界面
node src/cli.ts -p "测试没过，修好它"             # 跑完一个任务，只输出回答
node src/cli.ts -c -p "刚才改了哪个文件？"        # 接着最近一次会话
node src/cli.ts --mode json "..."               # JSON 事件流
node src/cli.ts --mode rpc                      # 从标准输入收命令
node src/cli.ts --help
```

它在当前目录里工作，`bash` 工具执行命令前不会询问，也没有沙箱。先在一个可以随时丢弃的目录里试。

交互界面的按键：回车发送，模型在干活时就是插话；Alt+回车排队，等它干完再送；Ctrl+J 换行；Esc 取消，没送出去的话会回到输入框；Ctrl+C 清空输入，空的时候退出。

会话存在 `~/.mini-pi`，项目说明读 `AGENTS.md` 或 `CLAUDE.md`，Skill 读 `.pi/skills/`，扩展用 `-e 文件` 指定。

## 目录

| 位置 | 内容 | 课 |
| --- | --- | --- |
| `src/types.ts`、`faux.ts`、`loop.ts` | 共用的类型、假模型、两层循环 | 01–03 |
| `src/model/` | 流式拼装、两家接口、重试 | 04–06 |
| `src/execute.ts`、`validate.ts` | 校验、钩子、并行、取消 | 07–09 |
| `src/tools/` | read、edit、write、bash | 10–12 |
| `src/session/`、`context/edit.ts` | 存档、分支、压缩；让模型看不到某一条 | 13–15 |
| `src/context/`、`extensions.ts` | 系统提示词、Skill、扩展 | 16–18 |
| `src/ui/`、`agent.ts`、`modes/`、`cli.ts` | 界面、队列、三种模式、入口 | 19–21 |
| `src/recover.ts`、`codemode.ts` | 崩溃恢复、让模型写脚本调工具；命令行还没接上，用法看对应的课程脚本 | 22–23 |
| `src/evals/` | 和真 Pi 对比的任务与评测程序 | 24 |
| `src/approval.ts` | 等人批准时退出进程，批准后接着跑；命令行还没接上 | 25 |
| `src/tool-search.ts` | 工具太多时，搜到再加载；命令行还没接上 | 26 |
| `lessons/` | 每课的实验脚本，编号就是课号 | |

课程脚本多数不需要模型。需要的会在开头写明，读的环境变量是 `LLM_BASE_URL`、`LLM_API_KEY`，以及 `LLM_MODEL` 或 `LLM_MODELS`。

## 检查

```bash
pnpm typecheck
pnpm test
```
