import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { ToolContext } from "../types.ts";
import { bashTool } from "./bash.ts";

const bash = bashTool(tmpdir());
const run = (command: string, timeout?: number, context: Partial<ToolContext> = {}) =>
  bash.execute({ command, timeout }, { toolCallId: "t", ...context }).then((o) => o.content, (e: Error) => `失败 ${e.message}`);
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("输出、退出码、没有输出", async () => {
  assert.equal(await run("echo 你好; echo err >&2"), "你好\nerr");
  assert.equal(await run("echo x; exit 3"), "失败 x\n\n[退出码 3]");
  assert.equal(await run("exit 2"), "失败 [没有输出。退出码 2]");
  assert.equal(await run("true"), "（没有输出）");
  assert.equal(await run("kill -9 $$"), "失败 [没有输出。退出码 137]");
  assert.match(await run("cat"), /没有输出/, "标准输入是空的，不会等键盘");
});

test("超时结束整组进程，包括孙进程", async () => {
  const text = await run("sleep 30 & echo $!; sleep 30; echo 不该出现", 0.3);
  assert.match(text, /超过 0.3 秒/);
  assert.doesNotMatch(text, /不该出现/);
  await sleep(50);
  assert.equal(alive(parseInt(text.replace("失败 ", ""))), false);
});

test("取消也一样", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  assert.match(await run("sleep 30; echo x", undefined, { signal: controller.signal }), /命令被取消/);
});

test("留一个安静的后台进程，不会一直等；后台进程不停输出时，由超时结束", async () => {
  const started = performance.now();
  const pid = parseInt(await run("sleep 5 & echo $!"));
  assert.ok(performance.now() - started < 2000);
  assert.ok(alive(pid), "后台进程还在");
  process.kill(pid, "SIGKILL");
  assert.match(await run("perl -e '$|=1; while (1) { print qq(tick\\n); select(undef, undef, undef, 0.01) }' & exit 0", 0.5), /早就以退出码 0 结束/);
});

test("shell 退出后才到的输出不丢", async () => {
  assert.equal((await run("(sleep 0.05; echo 晚到) & echo 先到")), "先到\n晚到");
});

test("输出太多：留末尾，完整的在文件里", async () => {
  const text = await run("seq 1 5000");
  assert.match(text, /^3001\n/);
  const path = text.match(/完整输出在 (.*)\]/)![1]!;
  assert.equal(readFileSync(path, "utf8").trimEnd().split("\n").length, 5000);
  rmSync(path);
  assert.match(text, /第 3001-5000 行，共 5000 行/);
  const long = await run("head -c 300000 /dev/zero | tr '\\0' x");
  const spill = long.match(/完整输出在 (.*)\]/)![1]!;
  assert.equal(readFileSync(spill).length, 300000);
  rmSync(spill);
  assert.equal(existsSync(spill), false);
  assert.match(long, /这一行太长/);
});

test("timeout 写得离谱就直接拒绝", async () => {
  assert.match(await run("true", 3_000_000), /单位是秒/);
  assert.match(await run("true", -1), /大于 0/);
});
