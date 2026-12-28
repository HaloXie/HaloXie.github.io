// 交互界面：上面是对话，下面是输入框，共用一个终端。对照 Pi 1.12.0 的 modes/interactive/interactive-mode.ts。
import { format } from "node:util";
import type { Agent } from "../agent.ts";
import { textOf } from "../loop.ts";
import type { AgentEvent, Message } from "../types.ts";
import { Editor } from "../ui/editor.ts";
import { InputParser, type Key } from "../ui/input.ts";
import { Renderer, throttled, type Screen } from "../ui/render.ts";
import { plain, wrap } from "../ui/width.ts";

export type InteractiveIO = {
  input: NodeJS.ReadableStream & { setRawMode?: (on: boolean) => unknown };
  output: Screen & Partial<Pick<NodeJS.WriteStream, "on" | "off">>;
};
type Block = { text: string; style?: string; wrapped?: string[] };
const DIM = "2";
const BOLD = "1";
const RED = "31";
const paint = (line: string, style?: string) => (style ? `\x1b[${style}m${line}\x1b[0m` : line);
const short = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);
const contentOf =(message: Message) => (message.role === "assistant" ? textOf(message) : message.content);

/** 返回的 Promise 在用户退出时完成 */
export async function interactive(agent: Agent, { input, output }: InteractiveIO): Promise<void> {
  const editor = new Editor();
  const renderer = new Renderer(output);
  // 说完的内容只追加、不再改：滚出屏幕以后也就不需要改
  const transcript: Block[] = [];
  let streaming = "";
  const tools = new Map<string, string>();
  let width = output.columns;
  const { promise: closed, resolve: quit, reject: fail } = Promise.withResolvers<void>();

  const add = (text: string, style?: string) => void transcript.push({ text: plain(text), style });
  const rowsOf = (block: Block) => (block.wrapped ??= wrap(block.text, width).map((line) => paint(line, block.style)));

  const screen = throttled(() => {
    if (width !== output.columns) {
      width = output.columns;
      for (const block of transcript) block.wrapped = undefined;
    }
    const { steering, followUp } = agent.queued;
    const box = editor.render(width);
    const lines = [
      ...transcript.flatMap(rowsOf),
      ...(streaming ? rowsOf({ text: plain(streaming) }) : []),
      ...[...tools.values()].flatMap((text) => rowsOf({ text: `… ${plain(text)}`, style: DIM })),
      ...steering.map((m) => rowsOf({ text: `插话：${plain(contentOf(m))}`, style: DIM })[0]!),
      ...followUp.map((m) => rowsOf({ text: `排队：${plain(contentOf(m))}`, style: DIM })[0]!),
      paint("─".repeat(width), DIM),
      ...box.lines,
    ];
    try {
      renderer.render(lines, { row: lines.length - box.lines.length + box.cursor.row, col: box.cursor.col });
    } catch (error) {
      fail(error); // 多半在定时器里，直接抛出去就没有人恢复终端了
    }
  });

  const unsubscribe = agent.subscribe((event: AgentEvent) => {
    if (event.type === "message_update") streaming = textOf(event.message);
    else if (event.type === "message_end") {
      const { message } = event;
      if (message.role === "user") add(`> ${message.content}`, BOLD);
      if (message.role === "assistant") {
        streaming = "";
        if (textOf(message)) add(textOf(message));
        if (message.errorMessage) add(message.errorMessage, RED);
      }
    } else if (event.type === "tool_start") {
      // 写文件的参数可能有几千行，全显示会把会变的内容顶出屏幕，逼出整屏重画
      tools.set(event.toolCallId, short(`${event.toolName} ${JSON.stringify(event.args)}`));
    } else if (event.type === "tool_end") {
      add(`${event.result.isError ? "✗" : "✓"} ${tools.get(event.toolCallId) ?? event.toolName}`, DIM);
      tools.delete(event.toolCallId);
      if (event.result.isError) add(event.result.content.slice(0, 500), RED);
    }
    screen.request();
  });

  /** 没送出去的话放回输入框，排在正在打的字前面 */
  const giveBack = () => {
    const waiting = agent.takeQueued().map(contentOf);
    if (waiting.length > 0) editor.setText([...waiting, editor.text].filter((text) => text.trim()).join("\n\n"));
  };
  const submit = (queue: "steer" | "followUp") => {
    const text = editor.take().trim();
    if (!text) return;
    if (agent.running) return agent[queue](text);
    agent
      .prompt(text)
      .catch((error) => add(String(error), RED))
      .finally(() => {
        giveBack(); // 出错停下时，队列里可能还有话
        screen.now();
      });
  };

  const onKey = (key: Key) => {
    if (!editor.handle(key) && key.type === "key") {
      if (key.name === "enter") submit("steer");
      else if (key.name === "alt+enter") submit("followUp");
      else if ((key.name === "escape" || key.name === "ctrl+c") && agent.running) {
        giveBack(); // 先取走再取消。反过来，循环收尾时会把它们当成插话送进历史
        agent.abort();
      } else if (key.name === "ctrl+c" && editor.text) editor.setText("");
      else if (key.name === "ctrl+c" || (key.name === "ctrl+d" && !editor.text)) quit();
    }
    screen.now();
  };

  // 工具和扩展随手的 console.log 会直接写在画面中间，收进对话里显示
  const { log, warn, error } = console;
  console.log = console.warn = console.error = (...args) => (add(format(...args), DIM), screen.request());

  const parser = new InputParser(onKey);
  const onData = (chunk: Buffer) => parser.push(chunk);
  input.setRawMode?.(true);
  output.write("\x1b[?2004h"); // 请终端把粘贴内容包起来
  input.on("data", onData);
  input.on("end", quit);
  output.on?.("resize", screen.request);
  for (const message of agent.messages) if (contentOf(message) && message.role !== "toolResult") add(contentOf(message), message.role === "user" ? BOLD : undefined);
  screen.now();
  try {
    await closed;
  } finally {
    agent.abort();
    await agent.waitForIdle();
    Object.assign(console, { log, warn, error });
    unsubscribe();
    screen.stop();
    input.off("data", onData);
    input.off("end", quit);
    output.off?.("resize", screen.request);
    renderer.finish();
    output.write("\x1b[?2004l");
    input.setRawMode?.(false);
    input.pause();
  }
}
