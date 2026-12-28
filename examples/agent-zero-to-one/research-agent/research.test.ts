import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, type FauxResponseStep, fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import { lessonModel } from "../src/model.ts";
import { research } from "./agent.ts";
import { demoScript, NETWORK_QUOTE, submit } from "./demo.ts";
import { report } from "./report.ts";
import { createResearchServer } from "./server.ts";
import { corpusSources, webSources } from "./sources.ts";
import { RunStore } from "./store.ts";

delete process.env.LLM_BASE_URL;
const file = () => join(mkdtempSync(join(tmpdir(), "research-")), "run.jsonl");
const call = (name: string, args: JsonObject) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const run = (store: RunStore, script: FauxResponseStep[], limits?: { turns: number; tokens: number; ms: number }) =>
  research({ store, sources: corpusSources, caller: lessonModel(script), limits });
const started = (path = file()) => {
  const store = new RunStore(path);
  store.append({ type: "started", goal: "网络盘能不能用 WAL" });
  return store;
};

test("改写过的引文进不了库，报告里只有核对过的原句", async () => {
  const state = await run(started(), demoScript);
  assert.equal(state.finished?.reason, "complete");
  assert.deepEqual(state.evidence.map((e) => e.quote), [NETWORK_QUOTE]);
  assert.match(report(state), /\[WAL: Overview\]\(https:\/\/sqlite\.org\/wal\.html\)/);
});

test("在任何一条事件之后断掉，接着跑都能完成，做完的部分不重跑", async () => {
  const full = started();
  await run(full, demoScript);
  const lines = readFileSync(full.path, "utf8").trimEnd().split("\n");
  const planned = lines.findIndex((line) => line.includes('"type":"planned"'));
  const closed = lines.findIndex((line) => line.includes('"type":"question_closed"'));
  for (let cut = planned + 1; cut < lines.length; cut += 1) {
    const path = file();
    appendFileSync(path, `${lines.slice(0, cut).join("\n")}\n{"type":"evide`); // 最后一行写了一半
    const store = new RunStore(path);
    // 问题没关就从研究循环开始；关了只剩起草和评审
    const drafted = store.state.claims.length > 0;
    const script = cut <= closed ? demoScript.slice(1) : drafted ? demoScript.slice(-1) : demoScript.slice(-2);
    const state = await run(store, script);
    assert.equal(state.finished?.reason, "complete", `断在第 ${cut} 条`);
    assert.equal(state.evidence.length, 1, `断在第 ${cut} 条时证据重复`);
    assert.deepEqual(store.events.map((e) => e.seq), store.events.map((_, i) => i + 1));
  }
});

test("评审说引文没写到的结论，不进结论一节", async () => {
  const state = await run(started(), [...demoScript.slice(0, -1), submit({ extras: ["只有三台机器时可以"] })]);
  assert.equal(state.finished?.reason, "partial");
  assert.match(report(state), /没有能通过核对的结论[\s\S]*被评审拿掉的结论/);
});

test("没有证据时不起草，直接说没查到", async () => {
  const state = await run(started(), [submit(["作者哪年出生？"]), call("search_sources", { query: "birthday" }), call("close_question", { status: "no_evidence" })]);
  assert.equal(state.finished?.reason, "partial");
  assert.equal(state.claims.length, 0);
});

test("没存证据就想按已回答结束，会被工具挡回去", async () => {
  const state = await run(started(), [submit(["作者哪年出生？"]), call("close_question", { status: "answered" }), call("close_question", { status: "no_evidence" })]);
  assert.equal(state.questions[0]?.status, "no_evidence");
});

test("预算用完就停，重启也不会重新给一份预算", async () => {
  const store = started();
  const limits = { turns: 2, tokens: 1e9, ms: 60_000 };
  const state = await run(store, demoScript, limits);
  assert.equal(state.finished?.reason, "budget");
  assert.equal(state.spent.turns, 2);
  const again = new RunStore(store.path);
  assert.equal(again.state.spent.turns, 2);
});

test("卡住的请求到了时间上限会被打断，如实记成预算用完", async () => {
  const stuck: FauxResponseStep = (_context, options) => new Promise((resolve) => {
    const stop = () => resolve(fauxAssistantMessage("", { stopReason: "aborted" }));
    setTimeout(stop, 5_000).unref();
    options?.signal?.addEventListener("abort", stop, { once: true });
  });
  const begin = performance.now();
  const state = await run(started(), [submit(["网络盘能不能用 WAL？"]), stuck], { turns: 9, tokens: 1e9, ms: 200 });
  assert.equal(state.finished?.reason, "budget");
  assert.ok(performance.now() - begin < 2_000);
});

test("网页资料：不跟随跳转，不收别的格式和超大页面，只认 https", async () => {
  assert.throws(() => webSources(["http://example.com/"]), /只接受 https/);
  const reply = (response: () => Response) => webSources(["https://example.com/a"], async () => response()).read("web-1");
  await assert.rejects(reply(() => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })), /redirects/);
  await assert.rejects(reply(() => new Response("{}", { headers: { "content-type": "application/json" } })), /Unsupported content type/);
  await assert.rejects(reply(() => new Response("x".repeat(1_000_001), { headers: { "content-type": "text/plain" } })), /larger than/);
  const page = await reply(() => new Response("<title>T &amp; U</title><script>evil()</script><p>a&nbsp;<b>b</b></p>", { headers: { "content-type": "text/html" } }));
  assert.equal(page.title, "T & U");
  assert.equal(page.text, "T & U a b");
});

test("HTTP：不合格的请求被拒，断线后从漏掉的事件接着收", async (t) => {
  const { server } = createResearchServer({ dir: mkdtempSync(join(tmpdir(), "runs-")), caller: () => lessonModel([...demoScript]) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: string, type = "application/json") => fetch(base + path, { method: "POST", body, headers: { "content-type": type } });

  assert.equal((await post("/runs", "{}")).status, 400);
  assert.equal((await post("/runs", "{", "application/json")).status, 400);
  assert.equal((await post("/runs", "{}", "text/plain")).status, 415);
  assert.equal((await fetch(`${base}/runs/..%2F..%2Fpackage`)).status, 404);

  const created = await post("/runs", JSON.stringify({ goal: "网络盘能不能用 WAL" }));
  assert.equal(created.status, 202);
  const { id } = (await created.json()) as { id: string };
  const all = await (await fetch(`${base}/runs/${id}/events`)).text();
  const ids = [...all.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
  assert.deepEqual(ids, ids.map((_, i) => i + 1));
  assert.match(all, /event: finished/);
  const rest = await (await fetch(`${base}/runs/${id}/events`, { headers: { "last-event-id": "3" } })).text();
  assert.equal(rest.match(/^id: (\d+)$/m)?.[1], "4");
  // 收完了再重连，回 204，浏览器就不会一直连下去
  assert.equal((await fetch(`${base}/runs/${id}/events`, { headers: { "last-event-id": String(ids.length) } })).status, 204);
  // 冒用别的域名访问本机，拒绝
  const foreign = await new Promise((resolve) => get(`${base}/runs/${id}`, { headers: { host: "evil.example" } }, (response) => { response.resume(); resolve(response.statusCode); }));
  assert.equal(foreign, 403);
  const { report: text } = (await (await fetch(`${base}/runs/${id}`)).json()) as { report: string };
  assert.match(text, /全部问题都有证据/);
});

test("HTTP：重启后只接着跑没跑完的，不碰用户取消的", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runs-"));
  const paths = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"].map((id) => join(dir, `${id}.jsonl`));
  started(paths[0]);
  started(paths[1]).append({ type: "interrupted", message: "用户取消" });
  await createResearchServer({ dir, caller: () => lessonModel([...demoScript]) }).recover();
  assert.equal(new RunStore(paths[0] as string).state.finished?.reason, "complete");
  assert.equal(new RunStore(paths[1] as string).state.finished, undefined);
});
