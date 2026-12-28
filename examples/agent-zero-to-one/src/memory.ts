export interface Fact { key: string; value: string; source: string; at: string; supersededBy?: string }
export interface Episode { at: string; task: string; outcome: "ok" | "failed"; lesson: string }

/** 四类记忆的写入条件、取用方式和失效方式都不同，所以分开存。 */
export class Memory {
  working: string[] = []; // 当前任务的草稿，任务结束就清空
  readonly #episodes: Episode[] = [];
  readonly #facts: Fact[] = [];
  readonly #procedures = new Map<string, { steps: string; approvedBy: string }>();

  recordEpisode(episode: Episode) {
    this.#episodes.push(episode);
  }
  /** 同一个 key 有了新值，旧值标记为被取代，不删除，方便回查。 */
  learnFact(fact: Omit<Fact, "supersededBy">) {
    if (!fact.source) throw new Error("没有来源的内容不能存成事实");
    const current = this.fact(fact.key);
    if (current) current.supersededBy = fact.at;
    this.#facts.push({ ...fact });
  }
  fact = (key: string) => this.#facts.find((entry) => entry.key === key && !entry.supersededBy);
  history = (key: string) => this.#facts.filter((entry) => entry.key === key);

  /** 做法会改变以后每一次行为，要有人批准才写入。 */
  setProcedure(name: string, steps: string, approvedBy: string) {
    if (!approvedBy) throw new Error("做法要有人批准");
    this.#procedures.set(name, { steps, approvedBy });
  }

  /** 每次任务只取相关的，不把整个记忆库塞进上下文。 */
  recall(task: { name: string; factKeys: string[]; now: string; episodeDays?: number }) {
    const since = Date.parse(task.now) - (task.episodeDays ?? 30) * 86_400_000;
    return {
      procedure: this.#procedures.get(task.name)?.steps,
      facts: task.factKeys.flatMap((key) => this.fact(key) ?? []),
      episodes: this.#episodes.filter((entry) => entry.task === task.name && Date.parse(entry.at) >= since),
    };
  }
  finishTask() {
    this.working = [];
  }
}
