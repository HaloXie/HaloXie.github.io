import { readDoc } from "./corpus.ts";

export interface Claim { claim: string; docId: string; quote: string }

const flat = (value: string) => value.replace(/\s+/g, " ").trim();

/** 不用模型就能判的部分：文档存在、原句逐字出现在文档里。 */
export function checkQuote({ docId, quote }: Claim): string | undefined {
  const doc = readDoc(docId);
  if (!doc) return `文档 ${docId} 不存在`;
  if (flat(quote).length < 20) return "引文太短，证明不了结论";
  if (!flat(doc.body).includes(flat(quote))) return `引文不在 ${docId} 里`;
  return undefined;
}
