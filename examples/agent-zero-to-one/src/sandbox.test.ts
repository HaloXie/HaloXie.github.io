import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { runSandboxed } from "./sandbox.ts";

test("正常计算能拿到输出", async () => {
  assert.equal((await runSandboxed("console.log(6 * 7)")).stdout.trim(), "42");
});
for (const [name, source] of [
  ["读目录外的文件", 'import { readFileSync } from "node:fs"; console.log(readFileSync("/etc/hosts", "utf8"))'],
  ["起子进程", 'import { execSync } from "node:child_process"; console.log(execSync("id").toString())'],
] as const) {
  test(`${name}被拒绝`, async () => {
    const result = await runSandboxed(source);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /ERR_ACCESS_DENIED/);
  });
}
test("联网被拒绝：目标服务真的开着，但一次请求也没收到", async () => {
  let hits = 0;
  const server = createServer((_, response) => { hits += 1; response.end("ok"); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    assert.equal(await (await fetch(url)).text(), "ok"); // 先证明沙箱外能连上
    const result = await runSandboxed(`await fetch("${url}")`);
    assert.match(result.stderr, /ERR_ACCESS_DENIED/);
    assert.equal(hits, 1);
  } finally {
    server.close();
  }
});
test("看不到父进程的环境变量", async () => {
  process.env.SANDBOX_CANARY = "visible";
  assert.equal((await runSandboxed("console.log(process.env.SANDBOX_CANARY ?? 'none')")).stdout.trim(), "none");
});
test("死循环会被杀掉", async () => {
  assert.equal((await runSandboxed("while (true) {}", { timeoutMs: 300 })).stopped, "timeout");
});
