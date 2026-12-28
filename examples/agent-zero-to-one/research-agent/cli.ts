// 用法：node research-agent/cli.ts "问题" [--url https://…]… [--run 记录文件]
// 中断后用同一个 --run 再跑一次，会从没做完的地方接着做。
import { parseArgs } from "node:util";
import { lessonModel } from "../src/model.ts";
import { research } from "./agent.ts";
import { demoScript } from "./demo.ts";
import { progressLine, report } from "./report.ts";
import { sourcesFor } from "./sources.ts";
import { RunStore } from "./store.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { url: { type: "string", multiple: true }, run: { type: "string" } } });
const store = new RunStore(values.run ?? `.runs/${Date.now()}.jsonl`);
if (store.events.length === 0) store.append({ type: "started", goal: positionals[0] ?? "三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？", urls: values.url });
else if (positionals[0] && positionals[0] !== store.state.goal) throw new Error(`这份记录属于另一个问题：${store.state.goal}`);

store.subscribe((event) => {
  const line = progressLine(event);
  if (line) console.error(`  ${line}`);
});

const controller = new AbortController();
process.once("SIGINT", () => controller.abort(new Error("用户取消")));
const caller = lessonModel(demoScript);
try {
  const state = await research({ store, sources: sourcesFor(store.state.urls), caller, judge: judgeFrom(caller), signal: controller.signal });
  console.log(report(state));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  store.append({ type: "interrupted", message });
  console.error(`中断：${message}\n接着跑：node research-agent/cli.ts --run ${store.path}`);
  process.exitCode = 1;
}

/** 设了 LLM_JUDGE_MODEL 就让另一个模型来评审。 */
function judgeFrom({ models, model, live }: ReturnType<typeof lessonModel>) {
  const id = process.env.LLM_JUDGE_MODEL;
  return { models, model: live && id ? { ...model, id, name: id } : model };
}
