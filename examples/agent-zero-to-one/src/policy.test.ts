import assert from "node:assert/strict";
import { test } from "node:test";
import { ToolFailure, withPolicy } from "./policy.ts";

const kindOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => undefined, (reason: unknown) => reason);
  return error instanceof ToolFailure ? error.kind : error;
};
const read = { effect: "read", timeoutMs: 50, retries: 2, backoffMs: 1 } as const;

test("读操作的临时故障会重试，第三次成功就返回", async () => {
  let calls = 0;
  const value = await withPolicy(read, async () => {
    calls += 1;
    if (calls < 3) throw new Error("503");
    return "ok";
  });
  assert.deepEqual([value, calls], ["ok", 3]);
});

test("找不到不重试", async () => {
  let calls = 0;
  const kind = await kindOf(withPolicy(read, async () => { calls += 1; throw new ToolFailure("not_found", "x"); }));
  assert.deepEqual([kind, calls], ["not_found", 1]);
});

test("写操作超时只执行一次，并报结果未知", async () => {
  let calls = 0;
  const kind = await kindOf(withPolicy({ ...read, effect: "write" }, (signal) => {
    calls += 1;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  }));
  assert.deepEqual([kind, calls], ["unknown_outcome", 1]);
});

test("工具不理会信号，到点也会报超时", async () => {
  const started = performance.now();
  const kind = await kindOf(withPolicy({ ...read, retries: 0 }, () => new Promise((resolve) => setTimeout(resolve, 500, "late"))));
  assert.equal(kind, "transient");
  assert.ok(performance.now() - started < 400);
});

test("用户取消时不重试", async () => {
  let calls = 0;
  const controller = new AbortController();
  await kindOf(withPolicy(read, async () => { calls += 1; controller.abort(); throw new Error("cancelled"); }, controller.signal));
  assert.equal(calls, 1);
});
