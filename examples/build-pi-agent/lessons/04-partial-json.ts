// 第 04 课：参数是一段段到的。半截 JSON 怎么显示，为什么不能拿去执行，从头解析有多慢。
import { isDeepStrictEqual } from "node:util";
import { parseStreamingJson, parseToolCallArguments, StreamingJsonParser } from "@earendil-works/pi-ai";
import { assemble, type Delta } from "../src/model/assemble.ts";
import { parsePartialJson } from "../src/model/partial-json.ts";
import type { JsonSchema } from "../src/types.ts";
import { validate } from "../src/validate.ts";

if (process.argv[2] === "whole") {
  const json = JSON.stringify({ path: "a.ts", content: "const value = 1;\n".repeat((80 * 1024) / 17) });
  async function* deltas(): AsyncGenerator<Delta> {
    for (let at = 0; at < json.length; at += 4) yield { type: "call", key: 0, id: "1", name: "write", json: json.slice(at, at + 4) };
    yield { type: "stop", reason: "toolUse" };
  }
  const start = performance.now();
  let events = 0;
  for await (const _ of assemble(deltas())) events++;
  console.log(`80 KB：${events} 个事件，解析加每次深拷贝整条消息，共 ${Math.round(performance.now() - start)} 毫秒`);
  process.exit();
}

const prefixes = (json: string) => Array.from({ length: json.length }, (_, i) => json.slice(0, i + 1));
const parses = (json: string) => {
  try {
    return JSON.parse(json), true;
  } catch {
    return false;
  }
};

console.log("一、边到边显示");
const write = JSON.stringify({ path: "src/a.ts", content: 'say("你好");\n', overwrite: true });
for (const at of [6, 12, 29, 44, 58, write.length]) {
  console.log(`  收到 ${write.slice(0, at)}`);
  console.log(`  显示 ${JSON.stringify(parsePartialJson(write.slice(0, at)))}`);
}

console.log("\n二、每个位置断一次，有多少个能骗过校验");
const bash: JsonSchema = { type: "object", properties: { command: { type: "string" } }, required: ["command"] };
const command = JSON.stringify({ command: "rm -rf /tmp/demo/cache" });
const cuts = prefixes(command).slice(0, -1); // 去掉完整的那一个
const passed = cuts.map(parsePartialJson).filter((args) => validate(bash, args).length === 0) as { command: string }[];
console.log(`  完整参数：${command}`);
console.log(`  ${cuts.length} 个断点里，JSON.parse 能解析 ${cuts.filter(parses).length} 个，修补后通过校验 ${passed.length} 个`);
for (const danger of ["rm -rf /", "rm -rf /tmp", "rm -rf /tmp/demo"]) console.log(`  其中包括 ${JSON.stringify(danger)}：${passed.some((args) => args.command === danger)}`);
const cut = command.slice(0, command.indexOf("/tmp") + 1);
console.log(`  断在 ${cut}`);
console.log(`    Pi 的预览：${JSON.stringify(parseStreamingJson(cut))}`);
console.log(`    Pi 收尾时：${JSON.stringify(parseToolCallArguments(cut))}`);

console.log("\n三、和 Pi 的两个解析器逐个断点比");
const samples = {
  "写文件": write,
  "嵌套编辑": JSON.stringify({ path: "a.ts", edits: [{ oldText: "a\tb", newText: 'c"\\d' }, { oldText: "", newText: "é\u0001" }] }),
  "数字和字面量": '{"a": -12.5e3, "b": [1, 2.25, null, false], "c": {"d": true}}',
  "转义": '{"s": "\\u4f60\\n\\\\ \\/ \\ud83d\\ude00 尾巴  "}',
};
for (const [name, json] of Object.entries(samples)) {
  let old = 0;
  let current = 0;
  const differ: string[] = [];
  const incremental = new StreamingJsonParser();
  for (const [i, prefix] of prefixes(json).entries()) {
    incremental.append(json[i]!);
    const mine = parsePartialJson(prefix) ?? {};
    if (isDeepStrictEqual(mine, parseStreamingJson(prefix))) old++;
    if (isDeepStrictEqual(mine, incremental.snapshot() ?? {})) current++;
    else differ.push(prefix);
  }
  console.log(`  ${name}：共 ${json.length} 个断点，和逐字符读的 StreamingJsonParser 相同 ${current}，和旧的 parseStreamingJson 相同 ${old}`);
  if (differ.length) console.log(`    第一个不同：${differ[0]}`);
}

console.log("\n四、写一个大文件，每段 4 个字符，光是解析预览要多久（毫秒，3 次取中位数）");
const median = (run: () => void) => {
  const times = Array.from({ length: 3 }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[1]!.toFixed(0).padStart(6);
};
for (const kb of [10, 20, 40, 80]) {
  const json = JSON.stringify({ path: "a.ts", content: "const value = 1;\n".repeat((kb * 1024) / 17) });
  const each = (step: (end: number) => void) => () => {
    for (let end = 4; end < json.length + 4; end += 4) step(Math.min(end, json.length));
  };
  const naive = median(each((end) => void parsePartialJson(json.slice(0, end))));
  let parseAt = 0;
  const lazy = median(() => {
    parseAt = 0;
    each((end) => {
      if (end < parseAt) return;
      parsePartialJson(json.slice(0, end));
      parseAt = end * 1.02;
    })();
  });
  const pi = median(() => {
    const parser = new StreamingJsonParser();
    each((end) => {
      parser.append(json.slice(end - 4, end));
      parser.snapshot();
    })();
  });
  console.log(`  ${kb} KB  每段都从头解析 ${naive}   长了 2% 才解析 ${lazy}   Pi 接着上次读 ${pi}`);
}
