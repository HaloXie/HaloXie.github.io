// 同一个文件的改动排队，不同文件照样并行。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/file-mutation-queue.ts。
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

const tails = new Map<string, Promise<unknown>>();

/** 读、改、写三步都要放在 run 里。软链接和真实路径算同一个文件 */
export function inFileOrder<T>(path: string, run: () => Promise<T>): Promise<T> {
  const key = realOf(resolve(path));
  const result = (tails.get(key) ?? Promise.resolve()).then(run);
  // 前一个失败了，后面的照样轮到
  const tail = result.catch(() => {});
  tails.set(key, tail);
  void tail.then(() => tails.get(key) === tail && tails.delete(key));
  return result;
}

/** 用同步版本：异步解析的快慢不一样，先来的可能后入队 */
function realOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path; // 文件还不存在
  }
}
