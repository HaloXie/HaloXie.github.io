// 两台记录仪上会动的部分：板上的粉笔字、纸带、两个写头、插头。build.mjs 用它画初始画面，页面用它逐帧重画。
// 画面只认文件里的文字：每一行文字是一行笔迹，写头停在文字末尾。世界坐标：x 向右，y 朝读者，z 向上。
import { pen } from '../shared/prism.mjs';
import { disk, UNIT, WRITE_FROM } from './model.mjs';

export const CUT = 18;                                                    // 插头拔出多远
export const BOARD = { x: -154, y: -44, row: 7.2, char: 2.7, z: 14 };     // 第一行字的起点、行距、字宽、板面高度
export const TAPE = { x: 42, w: 118, y: 11, row: 7.6, char: 1.6, z: 13, roll: 46 }; // y 是正在打的那一行，纸从 roll 处出来
export const PLUG = { front: -20, rear: 2, z: 9, prong: 9, splitter: [0, 40, -4] };

/** 一行文字里有笔迹的几段 [起, 止]：引号、冒号、逗号、空格处断开。 */
export function runs(line) {
  const found = [];
  [...line].forEach((char, index) => {
    if (' ":,'.includes(char)) return;
    const last = found.at(-1);
    if (last?.[1] === index) last[1] = index + 1; else found.push([index, index + 1]);
  });
  return found;
}

/** 文字写到了第几行、这一行第几个字。 */
export function endOf(text) {
  const lines = text.split('\n');
  return { row: lines.length - 1, column: lines.at(-1).length };
}

export function painter(camera) {
  const { at } = pen(camera);
  const path = (points) => `M${points.map((point) => at(...point).map((value) => value.toFixed(1)).join(' ')).join('L')}`;
  const shift = (...by) => at(...by).map((value, axis) => value - at(0, 0, 0)[axis]);

  const write = (text, { x, char, z }, yOf) => text.split('\n').map((line, row) => runs(line)
    .map(([from, to]) => path([[x + from * char, yOf(row), z], [x + (to - 0.25) * char, yOf(row), z]])).join('')).join('');

  /** old 是上一次存的整份，写新的之前已经擦掉，只剩粉笔灰；torn 为真时板上这份读不出来。 */
  function board({ text, old = '', torn = false }) {
    const y = (row) => BOARD.y + row * BOARD.row;
    const { row, column } = endOf(text);
    const ink = write(text, BOARD, y);
    const dust = old.split('\n').map((line, index) => (index > row && line ? path([[BOARD.x, y(index), BOARD.z], [BOARD.x + line.length * BOARD.char, y(index), BOARD.z]]) : '')).join('');
    return { dust, chalk: torn ? '' : ink, 'chalk-torn': torn ? ink : '', gantry: shift(0, row * BOARD.row, 0), pen: shift(column * BOARD.char, 0, 0) };
  }

  /** 纸带：正在打的一行总在打字头下，写完一行纸就往后走一格。没有换行结尾的最后一行是断掉的。 */
  function tape({ text, torn = false }) {
    const { row, column } = endOf(text);
    const y = (index) => TAPE.y - (row - index) * TAPE.row;
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    const ink = { x: TAPE.x + 8, char: TAPE.char, z: TAPE.z };
    const back = y(0) - 7;
    const teeth = Array.from({ length: 25 }, (_, index) => [TAPE.x + TAPE.w * index / 24, back + (index % 2) * 1.8, TAPE.z]);
    const holes = [];
    for (let hole = y(0) - 1; hole < TAPE.roll - 2; hole += TAPE.row / 2) for (const x of [TAPE.x + 3, TAPE.x + TAPE.w - 3]) holes.push(path([[x - 0.5, hole, TAPE.z], [x + 0.5, hole, TAPE.z]]));
    return {
      paper: `${path([...teeth, [TAPE.x + TAPE.w, TAPE.roll, TAPE.z], [TAPE.x, TAPE.roll, TAPE.z]])}Z`,
      holes: holes.join(''),
      ink: write(torn ? whole : text, ink, y),
      'ink-torn': torn ? write(text.slice(whole.length), ink, () => TAPE.y) : '',
      head: shift(column * TAPE.char, 0, 0),
    };
  }

  /** pull：0 插着，1 拔出来了。线的另一头固定在分线盒上，插头退出来线就弯了。 */
  function plug(pull) {
    const from = [0, PLUG.rear + CUT * pull, PLUG.z];
    const cable = Array.from({ length: 17 }, (_, index) => {
      const t = index / 16;
      const ease = t * t * (3 - 2 * t);
      return [Math.sin(t * Math.PI * 2) * 7 * pull, from[1] + (PLUG.splitter[1] - from[1]) * t, from[2] + (PLUG.splitter[2] - from[2]) * ease];
    });
    // 插脚只画露在插座外面的那一截
    const near = PLUG.front + CUT * pull;
    const prongs = [-4, 4].map((x) => `${path([[x - 1.1, Math.max(PLUG.front, near - PLUG.prong), PLUG.z + 1.6], [x + 1.1, Math.max(PLUG.front, near - PLUG.prong), PLUG.z + 1.6], [x + 1.1, near, PLUG.z + 1.6], [x - 1.1, near, PLUG.z + 1.6]])}Z`).join('');
    return { cable: path(cable), prongs, plug: shift(0, CUT * pull, 0) };
  }
  return { board, tape, plug, path };
}

/** 猜之前的画面：第 6 步正要写盘，电还插着。 */
export const READY = { time: 5 * UNIT + WRITE_FROM - 1, pull: 0 };

/** 某一刻两台机器的样子，每个部件一个值：数组是平移量，字符串是路径。文字全部来自 disk()。
    wiped 从 0 到 1 是擦板的过程；模型里清空是一瞬间的事，只在动画里放慢。 */
export function scene(paint, { time, pull, wiped = 1 }) {
  const { step, writing, overwrite, append } = disk(time);
  const old = writing ? disk(step * UNIT).overwrite : '';
  const torn = writing && pull > 0;
  const rows = old.split('\n');
  const text = wiped < 1 ? rows.slice(0, Math.ceil(rows.length * (1 - wiped))).join('\n') : overwrite;
  return { ...paint.board({ text, old, torn }), ...paint.tape({ text: append, torn }), ...paint.plug(pull) };
}
