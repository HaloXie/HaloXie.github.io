import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface SandboxResult { code: number | null; stdout: string; stderr: string; stopped?: "timeout" | "output" }

/**
 * 在受限子进程里跑一段脚本：只能读写自己的临时目录，不能联网、不能起子进程，看不到父进程的环境变量。
 * Node 官方说明权限模型不防恶意代码。要跑不可信代码，把这一层换成容器或虚拟机。
 */
export function runSandboxed(source: string, { timeoutMs = 2_000, maxOutput = 10_000 } = {}): Promise<SandboxResult> {
  // --allow-net 从 Node 25 才有；更早的版本开了 --permission 也照样能联网
  if (Number(process.versions.node.split(".")[0]) < 25) return Promise.reject(new Error("沙箱需要 Node 25 以上，否则不限制联网"));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sandbox-")));
  const file = join(dir, "main.mjs");
  writeFileSync(file, source);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, "--max-old-space-size=128", file], { cwd: dir, env: {}, timeout: timeoutMs, killSignal: "SIGKILL" });
    const result: SandboxResult = { code: null, stdout: "", stderr: "" };
    const collect = (key: "stdout" | "stderr") => (chunk: Buffer) => {
      result[key] += chunk.toString();
      if (result[key].length > maxOutput) {
        result[key] = result[key].slice(0, maxOutput);
        result.stopped = "output";
        child.kill("SIGKILL");
      }
    };
    child.stdout.on("data", collect("stdout"));
    child.stderr.on("data", collect("stderr"));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (signal && !result.stopped) result.stopped = "timeout";
      resolve({ ...result, code });
    });
  });
}
