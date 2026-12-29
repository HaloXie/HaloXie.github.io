// 传送带上托板、插槽、闸门该是什么样子。只读 strict() 的返回值，不另写判断。
import { INPUTS } from './model.mjs';

/** 托板中心和闸板下沿的位置（世界坐标，和 build.mjs 同一套）。闸门在 x = 0。 */
export const BOARD = { start: -140, stopped: -72, sent: 134 };
export const BLADE = { shut: 31.5, wait: 42, open: 53 };
/** 托板上多出来的错零件最多画几块。 */
export const SPARES = 3;

/** 猜之前：题目那一处还没写对，闸门停在半高，不说会不会放行。 */
export const WAITING = { slots: ['filled', 'empty'], spares: 0, gate: 'wait', board: BOARD.start };

/** 每个声明过的变量一个插槽：用上了就插好；没用上就空着；同时有错误，就是一块插不进去的零件横在上面。 */
export function sceneOf({ ok, diagnostics }) {
  const unused = new Set(diagnostics.filter(({ code }) => code === 'unused_input').map(({ name }) => name));
  let wrong = diagnostics.filter(({ severity }) => severity === 'error').length;
  const slots = INPUTS.map((name) => {
    if (!unused.has(name)) return 'filled';
    if (wrong === 0) return 'empty';
    wrong -= 1;
    return 'jammed';
  });
  return { slots, spares: Math.min(wrong, SPARES), gate: ok ? 'open' : 'shut', board: ok ? BOARD.sent : BOARD.stopped };
}
