/** 一次运行的预算。任何一项用完就停，并说清是哪一项。 */
export class Budget {
  readonly limits: { turns: number; tokens: number; ms: number };
  readonly #started = performance.now();
  turns = 0;
  tokens = 0;
  constructor(limits: { turns: number; tokens: number; ms: number }) {
    this.limits = limits;
  }
  spend(tokens: number) {
    this.turns += 1;
    this.tokens += tokens;
  }
  exhausted(): "turns" | "tokens" | "time" | undefined {
    if (this.turns >= this.limits.turns) return "turns";
    if (this.tokens >= this.limits.tokens) return "tokens";
    if (performance.now() - this.#started >= this.limits.ms) return "time";
    return undefined;
  }
}
