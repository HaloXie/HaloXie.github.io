// 危险动作等人点头：把“在等”写进文件，进程退出；有了答复，再起一个进程从会话接着跑。
// 对照 Pi 1.12.0 的 packages/durable：beforeTool 返回 sleep，harness.signal() 送来答复。
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { Agent } from "./agent.ts";
import { type Before, createExecutor } from "./execute.ts";
import { toolCallsOf } from "./loop.ts";
import { recover, ToolLog } from "./recover.ts";
import { Session } from "./session/store.ts";
import type { Emit, ExecuteTools, ModelStream, Tool } from "./types.ts";

export type Question = { key: string; callId: string; toolName: string; shown: string; askedAt: number };
type Answer = { id: string; key: string; allow: boolean; reason?: string };
type Line = { asked: Question } | { answered: Answer } | { withdrawn: { callIds: string[]; reason: string } };
/** 返回要给人看的全文，不用批准就返回 undefined。批准只对这段文字有效，所以会影响后果的东西都要写进来 */
export type Ask = (toolName: string, args: Record<string, unknown>) => string | undefined | Promise<string | undefined>;

/** 还有调用在等批准。从执行器抛出去，让这次运行停在这里 */
export class Parked extends Error {
  override name = "Parked";
  readonly keys: string[];
  constructor(keys: string[]) {
    super(`${keys.length} 个调用在等批准，没有执行`);
    this.keys = keys;
  }
}

export class Approvals {
  readonly file: string;
  #ask: Ask;
  #ttl: number;
  #questions = new Map<string, Question>();
  #answers = new Map<string, Answer>();
  #withdrawn = new Map<string, string>();
  /** 这一批里没有执行、留到以后的调用。值是它在等的问题；只是排在后面的没有问题 */
  #held = new Map<string, string | undefined>();
  #inOrder = false;

  constructor(file: string, ask: Ask = () => undefined, ttl = 24 * 60 * 60 * 1000) {
    this.file = file;
    this.#ask = ask;
    this.#ttl = ttl;
    this.#load();
  }

  /** 还在等人回答的 */
  pending(): Question[] {
    this.#load();
    return [...this.#questions.values()].filter(({ key }) => !this.#answers.has(key) && !this.#isClosed(key));
  }

  /** 人的答复，由另一个进程写进来。第一次说的算数 */
  answer(key: string, allow: boolean, reason?: string): "accepted" | "duplicate" | "closed" {
    this.#load();
    if (this.#isClosed(key)) return "closed";
    const mine = { id: randomUUID(), key, allow, ...(reason && { reason }) };
    // 两个人可能同时在写：都追加进去，再读回来看谁排在前面
    this.#write({ answered: mine });
    this.#load();
    if (this.#isClosed(key)) return "closed";
    return this.#answers.get(key)?.id === mine.id ? "accepted" : "duplicate";
  }

  /** 这些调用里要批准的全部作废，包括已经批准但还没动手的、排在后面还没来得及问的 */
  withdraw(callIds: string[], reason: string) {
    this.#write({ withdrawn: { callIds, reason } });
  }

  /** 要排在别的 before 后面：它看到的参数必须就是最后执行的那份 */
  before: Before = async ({ call, args }) => {
    const hold = (key?: string) => (this.#held.set(call.id, key), { block: "在等批准" });
    if (this.#inOrder && this.#held.size > 0) return hold();
    // 问过的就一定要等到答复，哪怕重启以后这条规则没有了
    const shown = (await this.#ask(call.name, args)) ?? [...this.#questions.values()].find((question) => question.callId === call.id)?.shown;
    if (shown === undefined) return;
    const withdrawn = this.#withdrawn.get(call.id);
    if (withdrawn) return { block: withdrawn };

    const key = createHash("sha256").update(JSON.stringify([call.id, shown])).digest("hex").slice(0, 16);
    if (!this.#questions.has(key)) this.#write({ asked: { key, callId: call.id, toolName: call.name, shown, askedAt: Date.now() } });
    if (this.#isClosed(key)) return { block: "等批准的时间太长，已经作废。还需要做就重新发起" };
    const answer = this.#answers.get(key);
    if (!answer) return hold(key);
    if (!answer.allow) return { block: `用户不同意。${answer.reason ?? ""}` };
  };

  /** 包住执行器：同一批里不用等的照常跑完，还有在等的就抛 Parked */
  parking = (execute: ExecuteTools): ExecuteTools => async (calls, tools, emit, signal) => {
    this.#load();
    this.#held.clear();
    this.#inOrder = calls.some((call) => tools.find((tool) => tool.name === call.name)?.mode === "sequential");
    // 在等的调用没有结果，不能让监听者当成做完了记下来
    const quiet: Emit = (event) => (event.type === "tool_end" && this.#held.has(event.toolCallId) ? undefined : emit(event));
    const output = await execute(calls, tools, quiet, signal);
    if (this.#held.size > 0) throw new Parked([...this.#held.values()].filter((key) => key !== undefined));
    return output;
  };

  #isClosed(key: string) {
    const question = this.#questions.get(key);
    return !question || this.#withdrawn.has(question.callId) || Date.now() > question.askedAt + this.#ttl;
  }

  #write(line: Line) {
    // 开头的换行把上次没写完的半行隔开，和 ToolLog 一样
    appendFileSync(this.file, `\n${JSON.stringify(line)}\n`);
    this.#remember(line);
  }
  #load() {
    for (const map of [this.#questions, this.#answers, this.#withdrawn]) map.clear();
    if (!existsSync(this.file)) return;
    for (const text of readFileSync(this.file, "utf8").split("\n")) {
      try {
        if (text) this.#remember(JSON.parse(text));
      } catch {
        // 没写完的半行，当作没有
      }
    }
  }
  #remember(line: Line) {
    if ("asked" in line) {
      // 同一个调用换了内容再问，旧的那份就不用答了
      for (const { key, callId } of this.#questions.values()) if (callId === line.asked.callId) this.#questions.delete(key);
      this.#questions.set(line.asked.key, line.asked);
    } else if ("answered" in line) {
      if (!this.#answers.has(line.answered.key)) this.#answers.set(line.answered.key, line.answered);
    } else for (const callId of line.withdrawn.callIds) this.#withdrawn.set(callId, line.withdrawn.reason);
  }
}

/** 同一个会话同时只让一个进程跑，后来的等着。锁由操作系统管，进程被 kill -9 也会放开 */
export function lockSession(file: string, timeout = 60_000): () => void {
  const lock = new DatabaseSync(`${file}.lock`, { timeout });
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    throw new Error(`${file} 正被另一个进程使用`, { cause: error });
  }
  return () => lock.close();
}

export type RunOptions = { file: string; model: ModelStream; system: string; tools: Tool[]; ask: Ask; ttl?: number; before?: Before; prompt?: string };

/** 打开会话，补齐上次没有的结果，接着跑到说完或者又要等人。返回还在等的问题 */
export async function runSession({ file, model, system, tools, ask, ttl, before, prompt }: RunOptions): Promise<Question[]> {
  // 先拿锁再读文件：拿到以后读的，才是上一个进程写完的样子
  const unlock = lockSession(file);
  try {
    const approvals = new Approvals(`${file}.approvals`, ask, ttl);
    const log = new ToolLog(`${file}.tools`);
    const watched = tools.map(log.watch);
    const executeTools = approvals.parking(createExecutor({ before: async (context) => (await before?.(context)) || approvals.before(context) }));
    const session = await Session.open(file);
    const messages = session.messages();
    const finished = new Set(messages.map((message) => message.role === "toolResult" && message.toolCallId));
    const unfinished = messages.flatMap((message) => (message.role === "assistant" && message.stopReason === "toolUse" ? toolCallsOf(message) : [])).filter((call) => !finished.has(call.id));
    if (prompt && unfinished.length > 0) approvals.withdraw(unfinished.map((call) => call.id), "批准之前用户又说了话，这次请求作废。先看用户的新消息，还需要做就重新发起");

    for (let next = prompt; ; next = undefined) {
      try {
        for (const result of await recover(session.messages(), { tools: watched, log, executeTools, emit: log.listen })) await session.append(result);
        const agent = new Agent({ model, system, tools: watched, executeTools, messages: session.messages() });
        agent.subscribe(async (event) => void (event.type === "message_end" && (await session.append(event.message))));
        agent.subscribe(log.listen);
        if (next) await agent.prompt(next);
        else if (agent.messages.length > 0 && agent.messages.at(-1)!.role !== "assistant") await agent.continue();
        return [];
      } catch (error) {
        if (!(error instanceof Parked)) throw error;
        const pending = approvals.pending();
        // 答复可能正好在停下来之前到了，那就不能走，再来一遍
        if (error.keys.every((key) => pending.some((question) => question.key === key))) return pending;
      }
    }
  } finally {
    unlock();
  }
}
