// 第 08 课：同一个后端、同一批请求，只换工具定义，数一数模型给出的参数后端认不认。需要真实模型。
import type { Tool, ToolCall } from "@earendil-works/pi-ai";
import { int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { lessonModel } from "../src/model.ts";

const vague: Tool = {
  name: "tickets",
  description: "Query tickets.",
  parameters: obj({ status: opt(str()), date: opt(str()), n: opt(str()) }),
};
const values = ["open", "waiting_customer", "closed"] as const;
const status = opt(oneOf([...values], { description: "open = our team has not finished it; waiting_customer = we replied and wait for the customer" }));
const createdFrom = opt(str({ description: "Inclusive start date, YYYY-MM-DD", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }));
const limit = opt(int({ minimum: 1, maximum: 50, description: "Default 20" }));
const clear: Tool = {
  name: "list_tickets",
  description: "List support tickets, newest first. Read-only. Does not search ticket text.",
  parameters: obj({ status, created_from: createdFrom, limit }),
};
// 每次只在含糊的那份上改一处，看是哪一处在起作用
const variants: [string, Tool][] = [
  ["含糊的定义", vague],
  ["只改名字和说明", { ...vague, name: clear.name, description: clear.description }],
  ["只改日期字段", { ...vague, parameters: obj({ status: opt(str()), created_from: createdFrom, n: opt(str()) }) }],
  ["只改条数字段", { ...vague, parameters: obj({ status: opt(str()), date: opt(str()), limit }) }],
  ["只列状态枚举", { ...vague, parameters: obj({ status: opt(oneOf([...values])), date: opt(str()), n: opt(str()) }) }],
  ["枚举并解释含义", { ...vague, parameters: obj({ status, date: opt(str()), n: opt(str()) }) }],
  ["全部改完", clear],
];

// 每条写明后端要收到什么。今天固定为 2026-12-27，免得“昨天”每天变
const cases: { ask: string; status?: string; from?: string; limit?: number }[] = [
  { ask: "列出最近 5 张还没处理完的工单", status: "open", limit: 5 },
  { ask: "哪些工单在等客户回复？", status: "waiting_customer" },
  { ask: "12 月 1 日以后提的、已经关掉的工单", status: "closed", from: "2026-12-01" },
  { ask: "昨天开始新提的工单有哪些", from: "2026-12-26" },
  { ask: "看 3 张已解决的工单", status: "closed", limit: 3 },
  { ask: "我们回复过、对方还没理我们的单子，给我 10 张", status: "waiting_customer", limit: 10 },
];

// 第二个参数写 omit，就不声明 strict。有的端点会把没声明当成严格模式，可选参数全变必填
const { models, model, live } = lessonModel([], { supportsStrictMode: process.argv[3] !== "omit" });
if (!live) throw new Error("这一课比较真实模型的行为，先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");

const accepted = (args: Record<string, unknown>, want: (typeof cases)[number]) =>
  (args.status ?? undefined) === want.status &&
  ((args.created_from ?? args.date) ?? undefined) === want.from &&
  (want.limit === undefined || Number(args.limit ?? args.n) === want.limit);

async function score(label: string, tool: Tool, runs: number) {
  const jobs = cases.flatMap((want) => Array.from({ length: runs }, () => want));
  const failures = new Map<string, string>();
  let passed = 0;
  for (let i = 0; i < jobs.length; i += 6) {
    await Promise.all(
      jobs.slice(i, i + 6).map(async (want) => {
        const reply = await models.complete(model, {
          systemPrompt: "今天是 2026-12-27。用工具完成用户的请求。",
          messages: [{ role: "user", content: want.ask, timestamp: Date.now() }],
          tools: [tool],
        });
        const call = reply.content.find((block): block is ToolCall => block.type === "toolCall");
        if (call && accepted(call.arguments, want)) passed += 1;
        else failures.set(want.ask, call ? JSON.stringify(call.arguments) : `没有调用工具（${reply.stopReason}）`);
      }),
    );
  }
  return `${label}: ${passed}/${jobs.length}${[...failures].map(([ask, got]) => `\n  ${ask} → ${got}`).join("")}`;
}

const runs = Number(process.argv[2] ?? 5);
const reports = await Promise.all(variants.map(([label, tool]) => score(label, tool, runs)));
console.log(reports.join("\n"));
