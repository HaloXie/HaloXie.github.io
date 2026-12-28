// mini-pi -p "…"：只把最后的回答写到标准输出，返回退出码。对照 Pi 1.12.0 的 modes/print-mode.ts。
import type { Agent } from "../agent.ts";
import { textOf } from "../loop.ts";
import type { Output } from "./jsonl.ts";

export async function printMode(agent: Agent, prompt: string, output: Output): Promise<number> {
  await agent.prompt(prompt);
  const last = agent.messages.at(-1);
  if (last?.role !== "assistant") return 1;
  if (last.stopReason === "error" || last.stopReason === "aborted") {
    console.error(last.errorMessage ?? "没有正常结束");
    return 1;
  }
  await output.text(`${textOf(last)}\n`);
  if (last.stopReason === "length") console.error("回复写到了长度上限，不完整");
  return last.stopReason === "length" ? 1 : 0;
}
