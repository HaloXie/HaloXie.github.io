import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { obj } from "@earendil-works/pi-schema";
import { runLoop } from "./loop.ts";
import { inputTokens, lessonModel } from "./model.ts";

const parameters = obj({});
const flagsOf = async (execute: AgentTool<typeof parameters>["execute"]) => {
  const { models, model } = lessonModel([
    fauxAssistantMessage(fauxToolCall("probe", {}), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  const probe: AgentTool<typeof parameters> = { name: "probe", label: "Probe", description: "probe", parameters, execute };
  const { reason, messages } = await runLoop({ models, model, system: "s", goal: "g", tools: [probe], maxTurns: 3 });
  return [reason, ...messages.flatMap((m) => (m.role === "toolResult" ? [m.isError] : []))];
};
const content = [{ type: "text" as const, text: "x" }];

test("工具失败要标成失败：抛错和返回 isError 都算，循环继续", async () => {
  assert.deepEqual(await flagsOf(async () => ({ content, details: {} })), ["done", false]);
  assert.deepEqual(await flagsOf(async () => ({ content, details: {}, isError: true })), ["done", true]);
  assert.deepEqual(await flagsOf(async () => { throw new Error("x"); }), ["done", true]);
});

test("输入长度包含缓存读和缓存写", () => {
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  assert.equal(inputTokens({ input: 1, output: 1000, cacheRead: 20, cacheWrite: 300, totalTokens: 1321, cost }), 321);
});
