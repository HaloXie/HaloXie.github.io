import type { Evidence, RunEvent, RunState } from "./types.ts";

const endings = { complete: "全部问题都有证据，结论都通过核对", partial: "有问题没找到证据，或有结论没通过核对", budget: "预算用完，提前结束" };

/** 报告只从状态生成，不再调用模型，所以同一份状态永远得到同一份报告。 */
export function report(state: RunState): string {
  const cited: Evidence[] = [];
  // 两个问题可能引到同一句话，在出处里只列一次
  const cite = (evidenceId: string) => {
    const evidence = state.evidence.find((e) => e.id === evidenceId);
    if (!evidence) return "";
    const index = cited.findIndex((e) => e.sourceId === evidence.sourceId && e.quote === evidence.quote);
    return `[${index >= 0 ? index + 1 : cited.push(evidence)}]`;
  };
  const passed = state.claims.filter((claim) => claim.verdict?.ok);
  const rejected = state.claims.filter((claim) => claim.verdict && !claim.verdict.ok);
  const unanswered = state.questions.filter((q) => q.status !== "answered");
  const lines = [`# ${state.goal}`, "", `状态：${state.finished ? endings[state.finished.reason] : "进行中"}`, "", "## 结论", ""];
  lines.push(...(passed.length ? passed.map((claim) => `- ${claim.text} ${[...new Set(claim.evidenceIds.map(cite))].join("")}`) : ["没有能通过核对的结论。"]));
  if (unanswered.length) lines.push("", "## 没有查到", "", ...unanswered.map((q) => `- ${q.text}`));
  if (rejected.length) lines.push("", "## 被评审拿掉的结论", "", ...rejected.map((claim) => `- ${claim.text}（${claim.verdict?.reason}）`));
  if (cited.length) {
    lines.push("", "## 出处", "");
    for (const [index, evidence] of cited.entries()) {
      const source = state.sources.find((s) => s.id === evidence.sourceId);
      lines.push(`${index + 1}. “${evidence.quote}” — [${source?.title}](${source?.url})，读取于 ${source?.readAt.slice(0, 10)}，内容指纹 ${source?.hash}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function progressLine(event: RunEvent): string | undefined {
  switch (event.type) {
    case "planned": return `拆成 ${event.questions.length} 个问题：${event.questions.map((q) => q.text).join(" / ")}`;
    case "source_read": return `读了 ${event.source.id}`;
    case "evidence_added": return `证据 ${event.evidence.id} ← ${event.evidence.sourceId}`;
    case "question_closed": return `${event.questionId}：${event.status === "answered" ? "有证据" : "没查到"}`;
    case "claim_checked": return `${event.claimId}：${event.ok ? "通过" : event.reason}`;
    default: return undefined;
  }
}
