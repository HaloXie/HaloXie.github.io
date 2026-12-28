// 给真 Pi 用的扩展：把第 26 课的 240 个假工具注册成 deferred，只有 tool_search 找得到。
import { catalog } from "./26-catalog.ts";

export default function (pi: { registerTool: (tool: object) => void }) {
  for (const { name, description, parameters, execute } of catalog()) {
    pi.registerTool({
      name, label: name, description, parameters, exposure: "deferred",
      execute: async (toolCallId: string, args: object) => ({ content: [{ type: "text", text: (await execute(args, { toolCallId })).content }], details: {} }),
    });
  }
}
