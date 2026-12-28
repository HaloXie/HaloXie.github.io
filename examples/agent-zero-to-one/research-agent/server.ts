// 用法：node research-agent/server.ts，然后
//   curl -X POST localhost:8787/runs -H 'content-type: application/json' -d '{"goal":"…"}'
//   curl -N localhost:8787/runs/<id>/events
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { arr, compile, obj, opt, str } from "@earendil-works/pi-schema";
import { pool } from "../src/pool.ts";
import { type Caller, research } from "./agent.ts";
import { report } from "./report.ts";
import { sourcesFor } from "./sources.ts";
import { RunStore } from "./store.ts";
import type { StoredEvent } from "./types.ts";

const MAX_ACTIVE = 2;
const MAX_BODY = 20_000;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;
const RUN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const Body = compile(obj({ goal: str({ minLength: 4, maxLength: 500 }), urls: opt(arr(str({ maxLength: 2_000 }), { maxItems: 10 })) }));

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** shortcut: 没有登录和多用户隔离，只监听本机；要放到公网，先补鉴权、按用户限额和内网地址拦截。 */
export function createResearchServer({ dir, caller, judge }: { dir: string; caller: () => Caller; judge?: Caller }) {
  mkdirSync(dir, { recursive: true });
  const stores = new Map<string, RunStore>();
  const active = new Map<string, AbortController>();

  const open = (id: string): RunStore => {
    const path = join(dir, `${id}.jsonl`);
    if (!RUN_ID.test(id) || (!stores.has(id) && !existsSync(path))) throw new HttpError(404, "没有这次运行");
    const store = stores.get(id) ?? new RunStore(path);
    stores.set(id, store); // 同一次运行在进程里只有一个 store，序号才不会重复
    return store;
  };
  const start = async (id: string, store: RunStore) => {
    const controller = new AbortController();
    active.set(id, controller);
    try {
      await research({ store, sources: sourcesFor(store.state.urls), caller: caller(), judge, signal: controller.signal });
    } catch (error) {
      store.append({ type: "interrupted", message: error instanceof Error ? error.message : String(error) });
    } finally {
      active.delete(id);
    }
  };

  const server = createServer((request, response) => {
    route(request, response).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error); // 内部细节留在日志里，不回给调用方
      if (!response.headersSent) json(response, status, { error: error instanceof HttpError ? error.message : "内部错误" });
      else response.end();
    });
  });

  async function route(request: IncomingMessage, response: ServerResponse) {
    // 只监听本机还不够：恶意网页可以把自己的域名改指到 127.0.0.1，再借浏览器访问这里
    if (!LOCAL_HOST.test(request.headers.host ?? "")) throw new HttpError(403, "只接受本机地址");
    const [root, id = "", action] = new URL(request.url ?? "/", "http://localhost").pathname.split("/").slice(1);
    if (root !== "runs") throw new HttpError(404, "没有这个地址");

    if (request.method === "POST" && !id) {
      const body = await readBody(request);
      if (!Body.check(body)) throw new HttpError(400, `请求不合格：${JSON.stringify(Body.errors(body))}`);
      try {
        sourcesFor(body.urls);
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : "网址不合格");
      }
      if (active.size >= MAX_ACTIVE) throw new HttpError(429, "同时运行的研究太多，稍后再试");
      const runId = randomUUID();
      const store = new RunStore(join(dir, `${runId}.jsonl`));
      stores.set(runId, store);
      store.append({ type: "started", goal: body.goal, urls: body.urls });
      void start(runId, store);
      return json(response, 202, { id: runId, events: `/runs/${runId}/events` });
    }
    const store = open(id);
    if (request.method === "GET" && !action) return json(response, 200, { running: active.has(id), state: store.state, report: report(store.state) });
    if (request.method === "GET" && action === "events") return stream(request, response, store);
    if (request.method === "POST" && action === "cancel") {
      active.get(id)?.abort(new Error("用户取消"));
      return json(response, 202, { running: active.has(id) });
    }
    if (request.method === "POST" && action === "resume") {
      if (store.state.finished || active.has(id)) return json(response, 200, { running: active.has(id) });
      if (active.size >= MAX_ACTIVE) throw new HttpError(429, "同时运行的研究太多，稍后再试");
      void start(id, store);
      return json(response, 202, { running: true });
    }
    throw new HttpError(404, "没有这个操作");
  }

  return {
    server,
    /** 进程重启后，把上次没跑完的接着跑完。被用户取消的、中途出错的不算，要接着跑就调 resume。 */
    recover: () => {
      const unfinished = readdirSync(dir)
        .flatMap((file) => (file.endsWith(".jsonl") ? [file.slice(0, -".jsonl".length)] : []))
        .filter((id) => RUN_ID.test(id) && !active.has(id))
        .map((id) => ({ id, store: open(id) }))
        .filter(({ store }) => store.events.length > 0 && !store.state.finished && store.events.at(-1)?.type !== "interrupted");
      return pool(unfinished, MAX_ACTIVE, ({ id, store }) => start(id, store));
    },
  };
}

/** 先补发断线期间漏掉的事件，再接着推新的。事件自带序号，浏览器重连时会用 Last-Event-ID 带回来。 */
function stream(request: IncomingMessage, response: ServerResponse, store: RunStore) {
  const after = Number(request.headers["last-event-id"] ?? 0);
  if (!Number.isInteger(after) || after < 0) throw new HttpError(400, "Last-Event-ID 不合格");
  const ended = (event: StoredEvent) => event.type === "finished" || event.type === "interrupted";
  const last = store.events.at(-1);
  // 全部收完了还来重连：204 告诉 EventSource 不用再连
  if (last && ended(last) && after >= last.seq) return void response.writeHead(204).end();
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  const send = (event: StoredEvent) => response.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

  // 补发和订阅之间没有 await，中间不会漏事件
  const missed = store.events.slice(after);
  for (const event of missed) send(event);
  if (last && ended(last)) return void response.end();
  const unsubscribe = store.subscribe((event) => {
    send(event);
    if (ended(event)) response.end();
  });
  const heartbeat = setInterval(() => response.write(": keep-alive\n\n"), 15_000);
  response.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "只收 application/json");
  let raw = "";
  for await (const chunk of request.setEncoding("utf8")) {
    raw += chunk;
    if (raw.length > MAX_BODY) throw new HttpError(413, "请求太大");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "请求不是合法的 JSON");
  }
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}

if (import.meta.main) {
  const { lessonModel } = await import("../src/model.ts");
  const { demoScript } = await import("./demo.ts");
  const app = createResearchServer({ dir: process.env.RUNS_DIR ?? ".runs/server", caller: () => lessonModel([...demoScript]) });
  const port = Number(process.env.PORT ?? 8787);
  app.server.listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
  void app.recover();
}
