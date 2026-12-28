import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent } from "./agent.ts";
import { createExecutor } from "./execute.ts";
import { call, fauxModel, reply } from "./faux.ts";
import type { Message, Tool } from "./types.ts";

const said = (messages: Message[]) => messages.filter((m) => m.role === "user").map((m) => m.content);
const waitTool = (onStart: () => void): Tool => ({
  name: "wait",
  description: "",
  parameters: { type: "object" },
  execute: (_args, { signal }) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("取消")));
      onStart();
    }),
});

test("运行中再次 prompt 会报错，也不影响正在跑的那次", async () => {
  const agent = new Agent({ model: fauxModel([reply("好")]).stream, system: "", tools: [] });
  const running = agent.prompt("一");
  await assert.rejects(agent.prompt("二"), /正在运行/);
  await running;
  assert.deepEqual(said(agent.messages), ["一"]);
  assert.equal(agent.running, false);
});

test("监听者按顺序逐个等待，全部做完才算空闲", async () => {
  const order: string[] = [];
  const agent = new Agent({ model: fauxModel([reply("好")]).stream, system: "", tools: [] });
  agent.subscribe(async (e) => {
    if (e.type !== "agent_end") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    order.push("慢的");
  });
  agent.subscribe((e) => void (e.type === "agent_end" && order.push("快的")));
  void agent.prompt("一");
  await agent.waitForIdle();
  assert.deepEqual(order, ["慢的", "快的"]);
});

test("收尾时才插进来的话，也会接着跑完", async () => {
  for (const queue of ["steer", "followUp"] as const) {
    const model = fauxModel([reply("一"), reply("二")]);
    const agent = new Agent({ model: model.stream, system: "", tools: [] });
    const stop = agent.subscribe((e) => {
      if (e.type !== "agent_end") return;
      stop();
      agent[queue]("还有");
    });
    await agent.prompt("开始");
    assert.equal(model.requests.length, 2);
    assert.deepEqual(said(agent.messages), ["开始", "还有"]);
  }
});

test("先取走排队的话再取消，它们不会进历史", async () => {
  const agent: Agent = new Agent({
    model: fauxModel([reply(call("wait")), reply("不该用到")]).stream,
    system: "",
    executeTools: createExecutor(),
    tools: [waitTool(() => {
      agent.followUp("后说");
      agent.steer("先说");
      assert.deepEqual(said(agent.takeQueued()), ["先说", "后说"]);
      agent.abort();
    })],
  });
  await agent.prompt("开始");
  assert.deepEqual(said(agent.messages), ["开始"]);
});

test("出错停下时，排队的话留在队列里等人处理", async () => {
  const agent = new Agent({ model: fauxModel([]).stream, system: "", tools: [] });
  const running = agent.prompt("开始");
  agent.followUp("然后");
  await running;
  assert.deepEqual(said(agent.takeQueued()), ["然后"]);
});

test("continue 从工具结果接着跑，最后一条是回答时拒绝", async () => {
  const history: Message[] = [{ role: "user", content: "一" }];
  const agent = new Agent({ model: fauxModel([reply("好")]).stream, system: "", tools: [], messages: history });
  await agent.continue();
  assert.equal(agent.messages.length, 2);
  assert.equal(history.length, 1);
  await assert.rejects(agent.continue(), /没有可以接着跑/);
});
