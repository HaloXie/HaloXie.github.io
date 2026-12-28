// mini-pi --mode rpc：从标准输入收命令，往标准输出发回应和事件。对照 Pi 1.12.0 的 modes/rpc/rpc-mode.ts。
import type { Agent } from "../agent.ts";
import { toWire } from "./json.ts";
import { readLines, type Output } from "./jsonl.ts";

type Command = { id?: string; type: string; message?: string };

/** 标准输入关闭时返回，返回前取消正在跑的任务 */
export async function rpcMode(agent: Agent, input: AsyncIterable<Buffer>, output: Output): Promise<number> {
  agent.subscribe((event) => output.line(toWire(event)));

  const handle = async (command: Command, succeed: (data?: object) => Promise<void>): Promise<void> => {
    const message = () => {
      if (typeof command.message !== "string") throw new Error(`${command.type} 需要 message 字符串`);
      return command.message;
    };
    switch (command.type) {
      case "prompt": {
        const text = message();
        if (agent.running) throw new Error("正在运行。用 steer 插话或 follow_up 排队");
        // “成功”只表示收下了。先回应再开始，对方总是先看到回应、后看到事件
        void succeed();
        agent
          .prompt(text)
          .catch((error) => output.line({ type: "error", error: String(error) }))
          .finally(() => output.line({ type: "agent_settled" }));
        return; // 不等它跑完
      }
      case "steer":
        agent.steer(message());
        return succeed();
      case "follow_up":
        agent.followUp(message());
        return succeed();
      case "abort": {
        const returned = agent.takeQueued().map((m) => m.content);
        agent.abort();
        await agent.waitForIdle();
        return succeed({ returned });
      }
      case "get_state":
        return succeed({ running: agent.running, messages: agent.messages.length, queued: agent.queued });
      default:
        throw new Error(`没有 ${command.type} 这个命令`);
    }
  };

  const respond = async (line: string) => {
    let command: Command;
    try {
      command = JSON.parse(line);
      if (typeof command?.type !== "string") throw new Error("缺少 type");
    } catch (error) {
      return output.line({ type: "response", command: "parse", success: false, error: String(error) });
    }
    const { id, type } = command;
    try {
      await handle(command, (data) => output.line({ id, type: "response", command: type, success: true, ...(data && { data }) }));
    } catch (error) {
      await output.line({ id, type: "response", command: type, success: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  // 不等上一条命令处理完就读下一条：abort 要等任务停稳，期间 get_state 也该有回应
  const handling = new Set<Promise<void>>();
  for await (const line of readLines(input)) {
    if (!line.trim()) continue;
    const task = respond(line).finally(() => handling.delete(task));
    handling.add(task);
  }
  agent.takeQueued();
  agent.abort();
  await Promise.all([agent.waitForIdle(), ...handling]);
  return 0;
}
