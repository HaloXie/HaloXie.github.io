import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTask, writeFiles, type Subject } from "./run.ts";
import { harderTasks, tasks } from "./tasks.ts";

for (const task of [...tasks, ...harderTasks]) {
  test(`判卷：${task.name}`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "eval-test-"));
    t.after(() => rm(dir, { recursive: true }));
    await writeFiles(dir, task.files);
    assert.ok(await task.check(dir, "已完成"), "什么都没做也判过了");
    try {
      await task.solve(dir);
      assert.equal(await task.check(dir, ""), undefined);
    } finally {
      await task.cleanup?.(dir);
    }
  });
}

test("没跑成和没做对分开记", async () => {
  const subject = (code: string): Subject => ({
    name: "假的",
    async command(_, home) {
      await writeFile(join(home, "agent.mjs"), code);
      return { args: [join(home, "agent.mjs")], env: {} };
    },
  });
  const say = (stopReason: string) => `console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "已改好" }], stopReason, usage: { input: 5, output: 1 } } }));`.replace("stopReason,", `stopReason: "${stopReason}",`);
  assert.equal((await runTask(subject(say("stop")), tasks[0]!)).verdict, "fail");
  assert.equal((await runTask(subject(say("error")), tasks[0]!)).verdict, "broken");
  assert.equal((await runTask(subject("throw new Error('配置不对')"), tasks[0]!)).verdict, "broken");
  assert.match((await runTask(subject("setInterval(() => {}, 1000)"), tasks[0]!, 300)).reason!, /超时/);
});
