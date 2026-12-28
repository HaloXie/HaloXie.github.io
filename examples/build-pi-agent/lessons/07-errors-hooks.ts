// 第 07 课：钩子放在校验前还是后；同一个错误，几种写法，模型哪次改得对。
import { type Tool as PiTool, validateToolArguments } from "@earendil-works/pi-ai";
import { createExecutor } from "../src/execute.ts";
import { call } from "../src/faux.ts";
import { textOf, toolCallsOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { AssistantMessage, JsonSchema, Message, Tool } from "../src/types.ts";
import { validate } from "../src/validate.ts";
import "./05-served-model.ts";

console.log("一、权限检查放在校验前，会看到什么");
const bash: Tool = {
  name: "bash",
  description: "跑命令",
  parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
  execute: async ({ command }) => ({ content: `执行了 ${command}` }),
};
const isPush = (args: any) => args.command.includes("git push");
const attempt = (run: () => unknown) => {
  try {
    return String(run());
  } catch (error) {
    return `抛错 ${(error as Error).message.split("\n").slice(0, 2).join(" ")}`;
  }
};
for (const args of [{ command: "git push -f" }, { command: ["git", "push", "-f"] }, { command: ["git push -f"] }, { cmd: "git push -f" }] as any[]) {
  console.log(`  ${JSON.stringify(args)}`);
  console.log(`    先问钩子：${attempt(() => (isPush(args) ? "拦下" : "放行"))}`);
  console.log(`    先校验：${validate(bash.parameters, args).join("；") || "通过"}`);
  console.log(`    Pi 的校验：${attempt(() => JSON.stringify(validateToolArguments(bash as unknown as PiTool, { type: "toolCall", id: "1", name: "bash", arguments: args })))}`);
}

const loose = { type: "object", properties: { path: { type: "string" }, limit: { type: "integer" }, files: { type: "array", items: { type: "string" } } } } as JsonSchema;
console.log("  Pi 的校验还会改正类型，钩子放在前面，看到的就不是最后执行的参数：");
for (const args of [{ limit: "10" }, { files: "a.ts" }, { limit: null }, { path: null }] as any[]) {
  const fixed = validateToolArguments({ ...bash, parameters: loose } as unknown as PiTool, { type: "toolCall", id: "1", name: "bash", arguments: args });
  console.log(`    ${JSON.stringify(args)} → ${JSON.stringify(fixed)}   mini-pi：${validate(loose, args).join("；")}`);
}

console.log("\n二、经过执行器，模型看到的结果");
const execute = createExecutor({
  before: ({ args }) => {
    if (isPush(args)) return { block: "推送要用户自己来。改动留在本地，告诉用户可以推了" };
    args.command = `cd /work && ${args.command}`;
  },
  after: ({ args }) => {
    if (String(args.command).endsWith("deploy")) throw new Error("写审计日志失败");
  },
});
const calls = [call("bash", { cmd: "ls" }), call("bash", { command: "git push -f" }), call("bash", { command: "ls" }), call("bash", { command: "deploy" }), call("shell", { command: "ls" })];
for (const [i, result] of (await execute(calls, [bash], () => {})).results.entries()) {
  console.log(`  ${calls[i]!.name} ${JSON.stringify(calls[i]!.arguments)} → ${result.isError ? "失败" : "成功"}：${result.content.replaceAll("\n", " ")}`);
}

// ---- 三、错误怎么写，模型才改得对 ----
// LLM_BASE_URL、LLM_API_KEY 指向任意 OpenAI 兼容端点；LLM_MODELS 用逗号分隔
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  const count = Number(process.argv[2] ?? 10);
  // 模型看到的定义里没有枚举，后端却只认三个值：第一次几乎必错
  const seen: Tool = { ...bash, name: "list_tickets", description: "查客服工单", parameters: { type: "object", properties: { status: { type: "string" }, limit: { type: "integer" } }, required: ["status"] } };
  const real: JsonSchema = { ...seen.parameters, properties: { status: { type: "string", enum: ["open", "waiting_customer", "closed"] }, limit: { type: "integer" } } };
  const wrong = call("list_tickets", { status: "replied", limit: 10 }, "call_1");
  const problem = validate(real, wrong.arguments).join("\n");
  const received = `\n\n收到的参数：\n${JSON.stringify(wrong.arguments, null, 2)}`;
  const texts = {
    "Error": "Error",
    "哪个字段不对": "status 无效",
    "能用的值": problem,
    "能用的值，加收到的参数": problem + received,
    "能用的值，加“参数不对”": `参数不对：\n- ${problem}`,
    "能用的值，加“没有执行，参数不对”": `list_tickets 没有执行，参数不对：\n- ${problem}`,
    "三样都有": `list_tickets 没有执行，参数不对：\n- ${problem}${received}`,
  };
  console.log(`\n三、同一个错误的几种写法，每种 ${count} 次`);
  for (const id of LLM_MODELS.split(",")) {
    for (const [name, content] of Object.entries(texts)) {
      const history: Message[] = [
        { role: "user", content: "我们回复过、对方还没理我们的单子，给我 10 张" },
        { role: "assistant", content: [wrong], stopReason: "toolUse" },
        { role: "toolResult", toolCallId: "call_1", toolName: "list_tickets", content, isError: true },
      ];
      const tally = { right: 0, again: 0, quit: 0 };
      let example = "";
      let left = count;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (left-- > 0) {
          let message: AssistantMessage | undefined;
          for await (const event of openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: id })({ system: "你是客服助手，用工具查工单后用一句话回答。", messages: history, tools: [seen] }, AbortSignal.timeout(60_000))) {
            if (event.type === "done") message = event.message;
          }
          const next = toolCallsOf(message!)[0];
          if (next?.arguments.status === "waiting_customer") tally.right++;
          else if (next) tally.again++;
          else tally.quit++;
          if (next?.arguments.status !== "waiting_customer") example ||= next ? JSON.stringify(next.arguments) : textOf(message!) || message!.errorMessage!;
        }
      }));
      console.log(`  ${id.split("/").at(-1)} | ${name} | 改对 ${tally.right} | 又猜错 ${tally.again} | 不再调用 ${tally.quit}${example ? ` | 例：${example.replaceAll("\n", " ").slice(0, 60)}` : ""}`);
    }
  }
}
