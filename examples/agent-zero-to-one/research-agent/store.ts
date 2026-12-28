import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from "node:fs";
import { dirname } from "node:path";
import type { RunEvent, RunState, StoredEvent } from "./types.ts";

export function reduce(events: RunEvent[]): RunState {
  const state: RunState = { goal: "", questions: [], sources: [], evidence: [], claims: [], spent: { turns: 0, tokens: 0 } };
  for (const event of events) {
    switch (event.type) {
      case "started": state.goal = event.goal; state.urls = event.urls; break;
      case "planned": state.questions = event.questions.map((q) => ({ ...q, status: "open" })); break;
      case "source_read": if (!state.sources.some((s) => s.id === event.source.id)) state.sources.push(event.source); break;
      case "evidence_added": state.evidence.push(event.evidence); break;
      case "question_closed": state.questions = state.questions.map((q) => (q.id === event.questionId ? { ...q, status: event.status } : q)); break;
      case "drafted": state.claims = event.claims.map((claim) => ({ ...claim })); break;
      case "claim_checked": state.claims = state.claims.map((c) => (c.id === event.claimId ? { ...c, verdict: { ok: event.ok, reason: event.reason } } : c)); break;
      case "spent": state.spent = { turns: state.spent.turns + event.turns, tokens: state.spent.tokens + event.tokens }; break;
      case "finished": state.finished = { reason: event.reason, message: event.message }; break;
    }
  }
  return state;
}

/** 一次运行一个 JSONL 文件，只追加。同一个文件同一时刻只能有一个进程写。 */
export class RunStore {
  readonly path: string;
  readonly events: StoredEvent[];
  readonly #listeners = new Set<(event: StoredEvent) => void>();

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.events = existsSync(path) ? load(path) : [];
  }
  get state(): RunState {
    return reduce(this.events);
  }
  append(event: RunEvent) {
    const stored: StoredEvent = { ...event, seq: this.events.length + 1, at: new Date().toISOString() };
    appendFileSync(this.path, `${JSON.stringify(stored)}\n`); // 先落盘，再改内存、再通知
    this.events.push(stored);
    for (const listener of this.#listeners) listener(stored);
  }
  subscribe(listener: (event: StoredEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

function load(path: string): StoredEvent[] {
  const raw = readFileSync(path);
  // 进程可能死在写一行的中途：没有换行结尾的最后一行不算数，截掉再继续
  const complete = raw.lastIndexOf(0x0a) + 1;
  if (complete < raw.length) truncateSync(path, complete);
  return raw.subarray(0, complete).toString("utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as StoredEvent);
}
