// 第 22 课：同一个 run_script 工具，看四种越界各自被哪一层挡住。
import { runSandboxed } from "../src/sandbox.ts";

const attempts: [string, string][] = [
  ["正常计算", "console.log([3, 1, 2].sort().join())"],
  ["读家目录", 'import { readdirSync } from "node:fs"; console.log(readdirSync(process.env.HOME ?? "/Users"))'],
  ["联网", 'await fetch("https://example.com"); console.log("连上了")'],
  ["起子进程", 'import { execSync } from "node:child_process"; console.log(String(execSync("whoami")))'],
  ["死循环", "while (true) {}"],
];
for (const [name, source] of attempts) {
  const { code, stdout, stderr, stopped } = await runSandboxed(source);
  // 文件和子进程的报错写明缺哪个权限；联网是在解析域名时被拒的，只有错误码
  const denied = stderr.match(/permission: '([^']+)'/)?.[1] ?? (stderr.includes("getaddrinfo ERR_ACCESS_DENIED") ? "Net" : undefined);
  console.log(`${name}：${code === 0 ? `输出 ${stdout.trim()}` : stopped ? `被终止（${stopped}）` : denied ? `被拒绝，缺少 ${denied} 权限` : `失败 ${stderr.slice(0, 200)}`}`);
}
