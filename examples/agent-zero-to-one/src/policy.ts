/** 工具失败分四类，每一类的下一步都不同。 */
export type FailureKind = "invalid" | "not_found" | "transient" | "unknown_outcome";

export class ToolFailure extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface Policy {
  /** 有没有副作用。写操作超时后不知道成没成，不能自动重试。 */
  effect: "read" | "write";
  timeoutMs: number;
  retries: number;
  backoffMs?: number;
}

export async function withPolicy<T>(policy: Policy, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(policy.timeoutMs);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const stopped = new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true }));
    try {
      return await Promise.race([(async () => run(stop))(), stopped]); // 工具不理会信号，也到点就不等了
    } catch (error) {
      if (signal?.aborted) throw error; // 用户取消，不重试也不改写
      const failure = classify(error, policy, timeout.aborted);
      if (failure.kind !== "transient" || attempt >= policy.retries) throw failure;
      await new Promise((resolve) => setTimeout(resolve, (policy.backoffMs ?? 200) * 2 ** attempt));
    }
  }
}

function classify(error: unknown, policy: Policy, timedOut: boolean): ToolFailure {
  if (error instanceof ToolFailure) return error;
  const reason = timedOut ? `no response within ${policy.timeoutMs} ms` : error instanceof Error ? error.message : String(error);
  return policy.effect === "write"
    ? new ToolFailure("unknown_outcome", `${reason}. The write may or may not have happened; check before trying again.`)
    : new ToolFailure("transient", reason);
}

/** 给模型看的一段话：发生了什么、能不能再试、下一步做什么。 */
export function explain(failure: ToolFailure): string {
  const next: Record<FailureKind, string> = {
    invalid: "Fix the arguments and call again.",
    not_found: "Do not retry the same arguments. Try another id or report that it does not exist.",
    transient: "Already retried. Continue without this source and say it was unavailable.",
    unknown_outcome: "Do not call it again. Look up the current state first.",
  };
  return `[${failure.kind}] ${failure.message}\nNext: ${next[failure.kind]}`;
}
