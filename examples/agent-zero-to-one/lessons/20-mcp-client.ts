// 第 20 课：连上服务，只接入允许的工具，再把它包成 Agent 能用的 AgentTool。
import { fileURLToPath } from "node:url";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { McpClient, StdioTransport, toLlmContent } from "@earendil-works/pi-mcp";
import { lastText, runLoop } from "../src/loop.ts";
import { lessonModel } from "../src/model.ts";

const client = new McpClient({ name: "lesson-20", version: "1.0.0", protocol: "2026-07-28" });
await client.connect(new StdioTransport({ command: process.execPath, args: [fileURLToPath(new URL("./20-mcp-server.ts", import.meta.url))] }));
try {
  const allowed = new Set(["search_docs"]); // 服务以后多出来的工具不会自动进 Agent
  const offered = await client.listTools();
  const tools: AgentTool<any>[] = offered
    .filter((tool) => allowed.has(tool.name))
    .map((tool) => ({
      name: `docs_${tool.name}`,
      label: tool.name,
      description: tool.description ?? tool.name,
      parameters: { ...tool.inputSchema, type: "object", properties: tool.inputSchema.properties ?? {} },
      execute: async (_id, args, signal) => {
        const result = await client.callTool(tool.name, args as Record<string, unknown>, { signal });
        return { content: toLlmContent(result), details: undefined, isError: result.isError === true };
      },
    }));
  const resources = await client.listResources();
  console.log(`协议版本 ${client.protocolVersion}；工具 ${offered.map((tool) => tool.name).join(", ")}；资源 ${resources.length} 个`);

  const { models, model } = lessonModel([
    fauxAssistantMessage(fauxToolCall("docs_search_docs", { query: "WAL checkpoint" }), { stopReason: "toolUse" }),
    fauxAssistantMessage("最相关的是 wal-checkpoint。"),
  ]);
  const run = await runLoop({ models, model, system: "用工具找文档，只回答最相关的文档 id。", goal: "哪篇文档讲 checkpoint 什么时候触发？", tools, maxTurns: 4 });
  console.log(lastText(run.messages));
} finally {
  await client.close();
}
