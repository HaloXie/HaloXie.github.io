export interface Source { id: string; title: string; url: string; text: string; hash: string; readAt: string }
export interface Evidence { id: string; questionId: string; sourceId: string; quote: string; finding: string }
export interface Question { id: string; text: string; status: "open" | "answered" | "no_evidence" }
export interface Claim { id: string; text: string; evidenceIds: string[]; verdict?: { ok: boolean; reason: string } }
export type EndReason = "complete" | "partial" | "budget";

/** 运行过程就是一串事件；状态、进度流、断点续跑都从它来。 */
export type RunEvent =
  | { type: "started"; goal: string; urls?: string[] }
  | { type: "planned"; questions: { id: string; text: string }[] }
  | { type: "source_read"; source: Source }
  | { type: "evidence_added"; evidence: Evidence }
  | { type: "question_closed"; questionId: string; status: "answered" | "no_evidence" }
  | { type: "drafted"; claims: { id: string; text: string; evidenceIds: string[] }[] }
  | { type: "claim_checked"; claimId: string; ok: boolean; reason: string }
  | { type: "spent"; turns: number; tokens: number }
  /** 出错或被取消时记一笔；它不是终点，之后可以接着跑。 */
  | { type: "interrupted"; message: string }
  | { type: "finished"; reason: EndReason; message?: string };

export type StoredEvent = RunEvent & { seq: number; at: string };

export interface RunState {
  goal: string;
  urls?: string[];
  questions: Question[];
  sources: Source[];
  evidence: Evidence[];
  claims: Claim[];
  spent: { turns: number; tokens: number };
  finished?: { reason: EndReason; message?: string };
}
