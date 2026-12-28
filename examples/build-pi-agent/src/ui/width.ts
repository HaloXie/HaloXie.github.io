// 一段文字在终端里占几列。对照 Pi 1.12.0 的 packages/tui/src/utils.ts。
import { stripVTControlCharacters } from "node:util";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** 拆成人眼看到的“一个字”。一个家庭 emoji 是 8 个 UTF-16 单元、1 个字 */
export const graphemes = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment);

const emoji = /^\p{RGI_Emoji}$/v;
const invisible = /^[\p{Default_Ignorable_Code_Point}\p{Control}\p{Nonspacing_Mark}\p{Enclosing_Mark}]+$/v;
// 占两列的区段：中日韩文字、全角标点、谚文、国旗的半边。缺了哪段，那段文字就会把画面顶歪
const wide =
  /^[\u{1100}-\u{115f}\u{2e80}-\u{303e}\u{3041}-\u{a4cf}\u{a960}-\u{a97f}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe6f}\u{ff01}-\u{ff60}\u{ffe0}-\u{ffe6}\u{16fe0}-\u{1b2ff}\u{1f1e6}-\u{1f1ff}\u{20000}-\u{3fffd}\p{Emoji_Presentation}]/v;

// shortcut: 印地语、泰语等“基字加占列符号”的组合只按基字算，要支持这些文字时照 Pi 的 clusterWidth 补
export function graphemeWidth(grapheme: string): number {
  if (grapheme.length === 1 && grapheme >= " " && grapheme <= "~") return 1;
  if (invisible.test(grapheme)) return 0;
  return emoji.test(grapheme) || wide.test(grapheme) ? 2 : 1;
}

/** 颜色等控制序列不占列 */
export function visibleWidth(text: string): number {
  let width = 0;
  for (const grapheme of graphemes(stripVTControlCharacters(text))) width += graphemeWidth(grapheme);
  return width;
}

/** 工具输出里可能带清屏、移动光标的序列，原样写出去会毁掉画面 */
export const plain = (text: string) =>
  stripVTControlCharacters(text).replaceAll("\t", "   ").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, "");

/** 按列宽折行，只接受不带控制序列的文字。颜色在折完以后逐行加 */
export function wrap(text: string, width: number): string[] {
  return text.split("\n").flatMap((line) => {
    const rows = [""];
    let used = 0;
    for (const grapheme of graphemes(line)) {
      const w = graphemeWidth(grapheme);
      if (used + w > width) {
        rows.push("");
        used = 0;
      }
      rows[rows.length - 1] += grapheme;
      used += w;
    }
    return rows;
  });
}
