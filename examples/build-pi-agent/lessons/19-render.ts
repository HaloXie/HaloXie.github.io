// 第 19 课：流式输出时怎样画屏幕。全部跑在内存里的 80×24 虚拟终端上，不动你的真实终端。
import { fauxModel, reply } from "../src/faux.ts";
import { textOf } from "../src/loop.ts";
import { Renderer, throttled, type Screen } from "../src/ui/render.ts";
import { VirtualTerminal } from "../src/ui/vt.ts";
import { visibleWidth, wrap } from "../src/ui/width.ts";

const history = Array.from({ length: 30 }, (_, i) => `历史第 ${i + 1} 行：之前读过的文件和说过的话`);
const answer = "登录失败是因为 token 过期后没有刷新。refresh() 只在启动时调用了一次，之后一直用旧值。我把它挪进了请求拦截器，过期前五分钟自动换新。".repeat(5);
const request = { system: "", messages: [], tools: [] };
const frame = (text: string) => [...history, ...wrap(text, 80), "─".repeat(80), "> "];
async function frames(delay = 0) {
  const all: string[][] = [];
  for await (const event of fauxModel([reply(answer)], { delay }).stream(request)) if ("partial" in event) all.push(frame(textOf(event.partial)));
  return all;
}
const all = await frames();
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

// ---- 1. 三种画法 ----
type Draw = (lines: string[]) => void;
const ways: Record<string, (vt: Screen) => Draw> = {
  "清屏，全部重写": (vt) => (lines) => void vt.write(`\x1b[2J\x1b[H${lines.join("\r\n")}`),
  "清屏，只写最后 24 行": (vt) => (lines) => void vt.write(`\x1b[2J\x1b[H${lines.slice(-24).join("\r\n")}`),
  只写变化的行: (vt) => {
    const renderer = new Renderer(vt);
    return (lines) => renderer.render(lines);
  },
};
console.log(`一条 ${answer.length} 字的回复，分 ${all.length} 次到达，每次都画一帧：`);
for (const [name, make] of Object.entries(ways)) {
  const vt = new VirtualTerminal();
  // 终端不会等一帧写完才画。这里假设它每收到 1024 字节画一次，数一数有几次画的是半成品
  const half = { count: 0 };
  let writes: string[] = [];
  const draw = make({ columns: 80, rows: 24, write: (data) => writes.push(data) });
  let touched = 0;
  let pending = 0;
  for (const lines of all) {
    writes = [];
    draw(lines);
    vt.touched.clear();
    const bytes = Buffer.from(writes.join(""));
    // 按字符边界切，只为数中间画面
    let sent = 0;
    for (const token of bytes.toString().match(/\x1b\[[?\d;]*[A-Za-z]|[^]/gu) ?? []) {
      vt.write(token);
      sent += Buffer.byteLength(token);
      pending += Buffer.byteLength(token);
      if (pending >= 1024) {
        pending = 0;
        if (sent < bytes.length && !vt.screen.includes(">")) half.count++;
      }
    }
    touched += vt.touched.size;
  }
  console.log(`  ${name}：共 ${kb(vt.bytes)}，每帧动 ${(touched / all.length).toFixed(1)} 行，回滚区 ${vt.scrollback.length} 行，看不到输入框的中间画面 ${half.count} 次`);
}

// ---- 2. 宽度算错 ----
const byLength = (text: string, width: number) => text.match(new RegExp(`.{1,${width}}`, "gu")) ?? [""];
console.log("\n终端宽 20 列，一句中文边说边画，屏幕上最后剩下：");
const sentence = "先读配置文件，再改端口号，最后重启服务。";
for (const [name, split] of [["按 length 折行", byLength], ["按列宽折行", wrap]] as const) {
  const vt = new VirtualTerminal(20, 8);
  const renderer = new Renderer(vt);
  // Renderer 会拒绝超宽的行，坏版本只好照同样的写法手写一遍：回到上一帧开头，逐行重写
  let previous = 0;
  for (let at = 2; at <= sentence.length; at += 6) {
    const lines = [...split(sentence.slice(0, at), 20), "> "];
    if (split === wrap) renderer.render(lines);
    else vt.write(`${previous > 0 ? `\x1b[${previous}A` : ""}\r${lines.map((line) => `\x1b[2K${line}`).join("\r\n")}`);
    previous = lines.length - 1;
  }
  console.log(`  ${name}`);
  for (const line of vt.screen.filter(Boolean)) console.log(`    |${line}${" ".repeat(20 - visibleWidth(line))}|`);
}
console.log("\n字符        length  占几列");
for (const sample of ["ok", "中文", "👨‍👩‍👧", "🇨🇳", "🇨", "⚠️"]) console.log(`  ${sample}${" ".repeat(10 - visibleWidth(sample))}${String(sample.length).padEnd(8)}${visibleWidth(sample)}`);

// ---- 3. 要改的那行已经滚出屏幕 ----
console.log("\n屏幕高 6 行，第 1 行的“运行中”要改成“完成”，内容已有 9 行：");
const before = ["$ 测试：运行中", ...Array.from({ length: 7 }, (_, i) => `输出 ${i + 1}`), "> "];
const after = ["$ 测试：完成", ...before.slice(1)];
const show = (name: string, vt: VirtualTerminal) => console.log(`  ${name}\n    回滚区：${vt.scrollback.join(" / ")}\n    屏幕：  ${vt.screen.join(" / ")}`);
const naive = new VirtualTerminal(20, 6);
naive.write(before.join("\r\n"));
naive.write(`\x1b[8A\r\x1b[2K${after[0]}\x1b[8B`);
show("往上走 8 行再写", naive);
const fixed = new VirtualTerminal(20, 6);
const renderer = new Renderer(fixed);
renderer.render(before);
renderer.render(after);
show(`发现够不着，全部重画（${renderer.fullRedraws} 次）`, fixed);

console.log("\n同样改第 1 行，历史越长，这一次重画越贵：");
for (const count of [100, 1000, 10000]) {
  const vt = new VirtualTerminal();
  const long = new Renderer(vt);
  const lines = Array.from({ length: count }, (_, i) => `历史第 ${i + 1} 行：之前读过的文件和说过的话`);
  long.render(lines);
  const start = vt.bytes;
  long.render(["改了", ...lines.slice(1)]);
  console.log(`  ${count} 行：${kb(vt.bytes - start)}`);
}

// ---- 4. 限速 ----
console.log("\n每 3 毫秒来一小段，画多少帧：");
for (const ms of [0, 16]) {
  const vt = new VirtualTerminal();
  const slow = new Renderer(vt);
  let lines = [""];
  let count = 0;
  const loop = throttled(() => (count++, slow.render(lines)), ms);
  for await (const event of fauxModel([reply(answer)], { delay: 3 }).stream(request)) {
    if (!("partial" in event)) continue;
    lines = frame(textOf(event.partial));
    if (ms) loop.request();
    else loop.now();
  }
  loop.now();
  console.log(`  ${ms ? "最多每 16 毫秒一帧" : "来一段画一帧    "}：${count} 帧，${kb(vt.bytes)}`);
}

// ---- 5. 真 Pi（可选）：PI_TUI 指向装好的 @earendil-works/pi-tui 的 dist/index.js ----
{
  const vt = new VirtualTerminal();
  const mine = new Renderer(vt);
  for (const lines of all) mine.render(lines);
  const streamed = vt.bytes;
  mine.render(["改了", ...all.at(-1)!.slice(1)]);
  console.log(`\nmini-pi：同样 ${all.length} 帧共 ${kb(streamed)}，再改第 1 行写出 ${vt.bytes - streamed} 字节`);
}
if (process.env.PI_TUI) {
  const { TuiMainScreen, TuiAltScreen } = await import(process.env.PI_TUI);
  for (const [name, Tui] of [["Pi regular 模式", TuiMainScreen], ["Pi fullscreen 模式", TuiAltScreen]] as const) {
    let bytes = 0;
    const noop = () => {};
    const terminal = new Proxy({ columns: 80, rows: 24, kittyProtocolActive: true, write: (data: string) => (bytes += Buffer.byteLength(data)) } as any, {
      get: (target, key) => (key in target ? target[key] : noop),
    });
    const tui = new Tui(terminal);
    let lines = all[0]!;
    tui.addChild({ render: () => lines, invalidate: noop });
    tui.start();
    for (const next of all) {
      lines = next;
      tui.renderNow();
    }
    const streamed = bytes;
    lines = ["改了", ...lines.slice(1)];
    tui.renderNow();
    console.log(`${name}：同样 ${all.length} 帧共 ${kb(streamed)}，再改第 1 行写出 ${bytes - streamed} 字节`);
    tui.stop();
  }
}
