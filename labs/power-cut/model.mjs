// 同一次研究，两种存法。disk(t) 给出断电那一刻磁盘上真正剩下的文字，recover* 是重启后读文件的真实代码。
export const EVENTS = [
  { label: '拆出问题', tokens: 700, event: { type: 'planned', questions: ['WAL 能不能放网络盘'] } },
  { label: '读第一篇', tokens: 2400, event: { type: 'source_read', id: 'wal-overview' } },
  { label: '存证据 1', tokens: 900, event: { type: 'evidence_added', id: 'e1', from: 'wal-overview' } },
  { label: '读第二篇', tokens: 2600, event: { type: 'source_read', id: 'when-to-use' } },
  { label: '存证据 2', tokens: 1100, event: { type: 'evidence_added', id: 'e2', from: 'when-to-use' } },
  { label: '写结论', tokens: 1500, event: { type: 'drafted', claim: 'WAL 不能用于网络文件系统' } },
  { label: '核对结论', tokens: 800, event: { type: 'claim_checked', ok: true } },
];
/** 每一步占 100 格：前 60 格在等模型，后 40 格在写文件。真实的写盘只有一瞬间，这里放慢了。 */
export const UNIT = 100;
export const WRITE_FROM = 60;
export const END = EVENTS.length * UNIT;

export const spent = (steps) => EVENTS.slice(0, steps).reduce((sum, { tokens }) => sum + tokens, 0);

export const snapshot = (steps) => JSON.stringify({
  steps,
  tokens: spent(steps),
  ...Object.fromEntries(EVENTS.slice(0, steps).map(({ event: { type, ...rest } }, index) => [`${index + 1}.${type}`, Object.values(rest).flat().join(' ')])),
}, null, 1);
const line = (index) => `${JSON.stringify({ seq: index + 1, ...EVENTS[index].event })}\n`;

export function disk(time) {
  const step = Math.min(Math.floor(time / UNIT), EVENTS.length);
  const offset = time - step * UNIT;
  const writing = step < EVENTS.length && offset >= WRITE_FROM;
  const part = writing ? (offset - WRITE_FROM) / (UNIT - WRITE_FROM) : 0;
  const cut = (text) => text.slice(0, Math.floor(text.length * part));
  const lines = EVENTS.slice(0, step).map((_, index) => line(index)).join('');
  return {
    step, writing,
    // 覆盖写先清空旧文件，再从头写新的
    overwrite: writing ? cut(snapshot(step + 1)) : step > 0 ? snapshot(step) : '',
    append: writing ? lines + cut(line(step)) : lines,
  };
}

export function recoverOverwrite(text) {
  try {
    return { steps: JSON.parse(text).steps };
  } catch (error) {
    return { steps: 0, error: error.message };
  }
}

export function recoverAppend(text) {
  const complete = text.lastIndexOf('\n') + 1; // 没有换行结尾的最后一行不算数
  return { steps: text.slice(0, complete).split('\n').filter(Boolean).map((row) => JSON.parse(row)).length, dropped: text.length - complete };
}
