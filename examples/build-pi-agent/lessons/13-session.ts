// 第 13 课：会话怎么存。写到一半被杀、磁盘写满、忘了补换行，各丢多少。
// 设 PI_PACKAGE 为 @earendil-works/pi-coding-agent 的安装目录，会顺带跑真 Pi。
import { spawn } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Session } from "../src/session/store.ts";
import type { Message } from "../src/types.ts";

const user = (content: string): Message => ({ role: "user", content });
const lines = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const readArray = (file: string): number => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")).length;
  } catch {
    return 0;
  }
};

// 子进程：先存 2000 条 2KB 的消息，再一条接一条地写，直到被杀
if (process.argv[2] === "writer") {
  const [, , , kind, file] = process.argv as string[];
  const body = "x".repeat(2048);
  if (kind === "array") {
    const all = Array.from({ length: 2000 }, () => user(body));
    fs.writeFileSync(file!, JSON.stringify(all));
    process.send!("ready");
    while (true) {
      all.push(user(body));
      fs.writeFileSync(file!, JSON.stringify(all));
    }
  }
  const session = await Session.open(file!);
  for (let i = 0; i < 2000; i++) await session.append(user(body));
  process.send!("ready");
  while (true) await session.append(user(body));
}

const dir = fs.mkdtempSync(join(tmpdir(), "pi-13-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

console.log("一、写的过程中 kill -9，各 40 次，存档里原本有 2000 条");
async function killOnce(kind: string, file: string) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "writer", kind, file], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await new Promise((resolve) => child.once("message", resolve));
  await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 60));
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
}
for (const kind of ["array", "jsonl"]) {
  let lost = 0;
  let torn = 0;
  const files = Array.from({ length: 40 }, (_, i) => join(dir, `${kind}-${i}`));
  for (let i = 0; i < files.length; i += 4) await Promise.all(files.slice(i, i + 4).map((file) => killOnce(kind, file)));
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    if (kind === "jsonl" && !text.endsWith("\n")) torn++;
    const left = kind === "array" ? readArray(file) : (await Session.open(file)).messages().length;
    if (left < 2000) lost++;
    fs.rmSync(file);
  }
  console.log(`  ${kind === "array" ? "整个数组重写" : "一行一条追加"}：读不回原来 2000 条的 ${lost}/40${kind === "jsonl" ? `，末尾留下半行的 ${torn}/40` : ""}`);
}

console.log("\n二、聊 200 条、每条 2KB，一共往磁盘写了多少");
{
  const all: Message[] = [];
  let array = 0;
  const session = await Session.open(join(dir, "size.jsonl"));
  for (let i = 0; i < 200; i++) {
    all.push(user("x".repeat(2048)));
    array += JSON.stringify(all).length;
    await session.append(all.at(-1)!);
  }
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  console.log(`  整个数组重写：${mb(array)}；一行一条追加：${mb(fs.statSync(session.file).size)}`);
}

// ---- 三种读写方式，共用一套动作 ----
type Store = { append(text: string): Promise<unknown>; count(): number };
type Open = (file: string) => Promise<Store>;

/** 只会追加和跳过坏行，别的都没想到 */
const naive: Open = async (file) => {
  const entries = fs.existsSync(file) ? lines(file).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
  let leaf: string | null = entries.at(-1)?.id ?? null;
  return {
    async append(text) {
      const entry = { id: String(Math.random()), parentId: leaf, message: user(text) };
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
      entries.push(entry);
      leaf = entry.id;
    },
    count() {
      let n = 0;
      for (let at = leaf; at; n++) {
        const entry = entries.find((e) => e.id === at);
        if (!entry) break;
        at = entry.parentId;
      }
      return n;
    },
  };
};
const mini: Open = async (file) => {
  const session = await Session.open(file);
  return { append: (text) => session.append(user(text)), count: () => session.messages().length };
};
const stores: Record<string, Open> = { "没多想的 JSONL": naive, "mini-pi": mini };
if (process.env.PI_PACKAGE) {
  const { SessionManager } = await import(join(process.env.PI_PACKAGE, "dist/index.js"));
  const { version } = JSON.parse(fs.readFileSync(join(process.env.PI_PACKAGE, "package.json"), "utf8"));
  stores[`Pi ${version}`] = async (file) => {
    const manager = SessionManager.open(file, dir, dir);
    return {
      append: async (text) => manager.appendMessage({ role: "user", content: text, timestamp: Date.now() }),
      count: () => manager.buildSessionContext().messages.length,
    };
  };
}

console.log("\n三、先聊 20 条，第 21 条只写进去半行，之后再聊 5 条。重新打开，模型能看到几条");
const append = fs.appendFileSync;
for (const [name, open] of Object.entries(stores)) {
  const seen: number[] = [];
  for (const restart of [true, false]) {
    const file = join(dir, `${name}-${restart}.jsonl`);
    let store = await open(file);
    for (let i = 1; i <= 20; i++) await store.append(`第 ${i} 条`);
    // 磁盘写满：写进去一半，然后报错
    fs.appendFileSync = ((path: string, data: string) => {
      append(path, data.slice(0, data.length / 2));
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    }) as typeof append;
    syncBuiltinESMExports();
    await store.append("第 21 条").catch(() => {});
    fs.appendFileSync = append;
    syncBuiltinESMExports();
    if (restart) store = await open(file);
    for (let i = 22; i <= 26; i++) await store.append(`第 ${i} 条`);
    seen.push((await open(file)).count());
  }
  console.log(`  ${name.padEnd(12)}  重启后接着聊：${seen[0]} 条    不重启接着聊：${seen[1]} 条`);
}

console.log("\n四、什么时候才有文件");
{
  const file = join(dir, "lazy.jsonl");
  const session = await Session.open(file);
  console.log(`  打开之后：${fs.existsSync(file) ? "有" : "没有"}`);
  await session.append(user("把登录改成验证码"));
  console.log(`  发出第一句、模型还没回答：有，${lines(file).length} 行`);
  for (const line of lines(file)) console.log(`    ${line.replace(process.cwd(), "/demo")}`);
}
