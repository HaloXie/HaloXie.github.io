// 第 20 课：把同一份语料做成 MCP 服务。Tool 给模型调用，Resource 给宿主程序或用户选用。
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod";
import { corpus, readDoc, searchDocs } from "../src/corpus.ts";

serveStdio(() => {
  const server = new McpServer({ name: "sqlite-docs", version: "1.0.0" });

  server.registerTool(
    "search_docs",
    {
      description: "Search the local SQLite docs. Returns ids and titles only.",
      inputSchema: z.object({ query: z.string().min(1).describe("English keywords") }),
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => ({ content: [{ type: "text", text: searchDocs(query).map((doc) => `${doc.id}: ${doc.title}`).join("\n") || "No match." }] }),
  );

  server.registerResource(
    "doc",
    new ResourceTemplate("sqlite-docs://{id}", {
      list: async () => ({ resources: corpus.map((doc) => ({ uri: `sqlite-docs://${doc.id}`, name: doc.title, mimeType: "text/plain" })) }),
    }),
    { description: "One SQLite document" },
    async (uri, { id }) => {
      const doc = readDoc(String(id));
      if (!doc) throw new Error(`Unknown document: ${id}`);
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text: doc.body }] };
    },
  );
  return server;
});
console.error("sqlite-docs ready"); // stdout 是协议通道，日志只能写 stderr
