// 临时故障自动重试。只在还没吐出任何内容时重试：已经显示给用户的字收不回来。
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelStream } from "../types.ts";

// 额度用完也是 429，但等几秒没有用
const QUOTA = /insufficient_quota|quota exceeded|billing/i;
const TEMPORARY = /^HTTP (?:408|409|429|5\d\d)\b|overloaded|rate.?limit|fetch failed|terminated|连接断开|ECONNRESET|ETIMEDOUT/i;
export const isTemporary = (error = "") => !QUOTA.test(error) && TEMPORARY.test(error);

export function withRetry(model: ModelStream, { retries = 3, baseMs = 1000 } = {}): ModelStream {
  return async function* (request, signal) {
    let started = false;
    for (let attempt = 0; ; attempt++) {
      let shown = false;
      for await (const event of model(request, signal)) {
        if (event.type === "start") {
          if (!started) yield event;
          started = true;
          continue;
        }
        if (event.type === "done") {
          const { stopReason, errorMessage } = event.message;
          if (!shown && stopReason === "error" && attempt < retries && isTemporary(errorMessage)) break;
          yield event;
          return;
        }
        shown = true;
        yield event;
      }
      try {
        await sleep(baseMs * 2 ** attempt, undefined, { signal });
      } catch {
        yield { type: "done", message: { role: "assistant", content: [], stopReason: "aborted", errorMessage: "已取消" } };
        return;
      }
    }
  };
}
