// 扩展：加工具、改参数、拦调用、改结果、改上下文。对照 Pi 1.12.0 的 core/extensions/。
// 扩展就是一段被 import 进来的代码，和主程序同一个进程、同样的权限。这里的接口是约定，不是隔离。
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { After, Before, CallContext } from "./execute.ts";
import type { Message, Tool } from "./types.ts";
import { validate } from "./validate.ts";

type Handlers = {
  /** 执行前改参数。返回新的参数，不返回就是不改 */
  rewrite_call: (context: CallContext) => void | Record<string, unknown> | Promise<void | Record<string, unknown>>;
  /** 执行前最后一道检查，看到的是改完之后的参数。返回 block 或抛错都不执行 */
  tool_call: Before;
  /** 执行后改结果 */
  tool_result: After;
  /** 每次请求前改要发给模型的消息，不影响存档 */
  context: (messages: Message[]) => void | Message[] | Promise<void | Message[]>;
};
type EventName = keyof Handlers;

export type ExtensionApi = {
  registerTool(tool: Tool): void;
  on<E extends EventName>(event: E, handler: Handlers[E]): void;
};
/** 扩展文件默认导出这样一个函数 */
export type Extension = (api: ExtensionApi) => void | Promise<void>;
export type ExtensionError = { extension: string; event: EventName; error: unknown };

export type ExtensionHost = {
  tools: Tool[];
  /** 交给 createExecutor */
  before: Before;
  after: After;
  /** 交给 runLoop */
  transformContext: (messages: Message[]) => Promise<Message[]>;
  /** 改结果、改上下文时出的错。不影响运行，界面要把它显示出来 */
  onError: (error: ExtensionError) => void;
};

/** 按顺序加载。有一个加载不了就抛错：少了的那个可能正是负责拦截的 */
export async function loadExtensions(paths: string[]): Promise<ExtensionHost> {
  const loaded: [string, Extension][] = [];
  for (const path of paths) {
    try {
      const { default: extension } = await import(pathToFileURL(resolve(path)).href);
      if (typeof extension !== "function") throw new Error("没有默认导出一个函数");
      loaded.push([path, extension]);
    } catch (error) {
      throw new Error(`扩展 ${path} 加载失败`, { cause: error });
    }
  }
  return createHost(loaded);
}

export async function createHost(extensions: [name: string, extension: Extension][]): Promise<ExtensionHost> {
  const tools = new Map<string, Tool>();
  const handlers: { extension: string; event: EventName; run: any }[] = [];
  for (const [extension, setup] of extensions) {
    await setup({
      registerTool(tool) {
        if (tools.has(tool.name)) throw new Error(`扩展 ${extension} 想注册 ${tool.name}，这个名字已经有了`);
        tools.set(tool.name, tool);
      },
      on: (event, run) => void handlers.push({ extension, event, run }),
    });
  }
  const of = <E extends EventName>(event: E) => handlers.filter((h) => h.event === event) as { extension: string; run: Handlers[E] }[];

  const host: ExtensionHost = {
    tools: [...tools.values()],
    onError: ({ extension, event, error }) => console.error(`扩展 ${extension} 处理 ${event} 时出错：`, error),

    async before(context) {
      // 先全部改完，再统一检查。混在一起按加载顺序跑，后面的改动会绕过前面的检查
      for (const { run } of of("rewrite_call")) {
        const args = await run({ ...context, args: structuredClone(context.args) });
        if (!args) continue;
        const problems = validate(context.tool.parameters, args);
        if (problems.length > 0) throw new Error(`扩展改过的参数不对：${problems.join("；")}`);
        for (const key of Object.keys(context.args)) delete context.args[key];
        Object.assign(context.args, args);
      }
      for (const { run } of of("tool_call")) {
        const args = deepFreeze(structuredClone(context.args));
        // call.arguments 是模型原来写的。留着它，检查的人就可能看错了对象
        const verdict = await run({ ...context, call: { ...context.call, arguments: args }, args });
        if (verdict) return verdict;
      }
      // 这里不接住错误：检查没做完就当没通过，由执行器拒绝这次调用
    },

    async after(context) {
      let { result } = context;
      for (const { extension, run } of of("tool_result")) {
        try {
          result = { ...result, ...(await run({ ...context, result })) };
        } catch (error) {
          host.onError({ extension, event: "tool_result", error });
        }
      }
      return { content: result.content, isError: result.isError, details: result.details };
    },

    async transformContext(messages) {
      if (of("context").length === 0) return messages;
      // 给副本，扩展怎么改都碰不到存下来的历史
      let current = structuredClone(messages);
      for (const { extension, run } of of("context")) {
        try {
          current = (await run(structuredClone(current))) ?? current;
        } catch (error) {
          host.onError({ extension, event: "context", error });
        }
      }
      return current;
    },
  };
  return host;
}

/** Object.freeze 只冻最外面一层 */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}
