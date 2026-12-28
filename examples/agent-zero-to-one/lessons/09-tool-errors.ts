// 第 09 课：四种失败，各自给模型看到什么。
import { setTimeout as sleep } from "node:timers/promises";
import { explain, type Policy, ToolFailure, withPolicy } from "../src/policy.ts";

const read: Policy = { effect: "read", timeoutMs: 300, retries: 2, backoffMs: 50 };
const write: Policy = { effect: "write", timeoutMs: 300, retries: 2 };
const slow = (signal: AbortSignal) => sleep(10_000, "ok", { signal }); // 10 秒才响应的服务

let attempts = 0;
const cases: [string, Policy, (signal: AbortSignal) => Promise<string>][] = [
  ["读：前两次 503，第三次成功", read, async () => { if (++attempts < 3) throw new Error("HTTP 503"); return `ok，试了 ${attempts} 次`; }],
  ["读：参数不对", read, async () => { throw new ToolFailure("invalid", "limit must be between 1 and 50, got 500"); }],
  ["读：没有这篇文档", read, async () => { throw new ToolFailure("not_found", 'No document "wal"'); }],
  ["读：一直没响应", read, slow],
  ["写：一直没响应", write, slow],
];
for (const [label, policy, run] of cases) {
  const started = performance.now();
  const output = await withPolicy(policy, run).catch((error: unknown) => {
    if (error instanceof ToolFailure) return explain(error);
    throw error;
  });
  console.log(`${label}（${Math.round(performance.now() - started)} ms）\n${output}\n`);
}
