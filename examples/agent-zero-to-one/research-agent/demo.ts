import { fauxAssistantMessage, fauxToolCall, type FauxResponseStep, type JsonObject, type JsonValue } from "@earendil-works/pi-ai";

const call = (name: string, args: JsonObject) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
export const submit = (result: JsonValue) => call("submit", { result });
export const NETWORK_QUOTE = "All processes using a database must be on the same host computer; WAL does not work over a network filesystem.";

/** 离线回放：查一个问题，第一次交的引文被改写过、入库时被拒，照抄原句后才存下。 */
export const demoScript: FauxResponseStep[] = [
  submit(["WAL 模式能不能用在网络文件系统上？"]),
  call("search_sources", { query: "WAL network filesystem" }),
  call("read_source", { id: "wal-overview" }),
  call("record_evidence", { sourceId: "wal-overview", quote: "WAL works on network filesystems if all hosts cooperate.", finding: "网络盘可用" }),
  call("record_evidence", { sourceId: "wal-overview", quote: NETWORK_QUOTE, finding: "所有进程必须在同一台机器上" }),
  call("close_question", { status: "answered" }),
  submit([{ text: "不能：WAL 不支持网络文件系统，使用同一个数据库的进程必须在同一台主机上。", evidenceIds: ["e1"] }]),
  submit({ extras: [] }),
];
