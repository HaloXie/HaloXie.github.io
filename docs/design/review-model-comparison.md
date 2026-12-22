# 中文审读模型对比：豆包 vs Gemini 4 Hydrogen（2026-12-16）

结论：审读模型改用 `vertex/gemini-4-hydrogen`，不再使用豆包。入口 `ruby scripts/review-zh.rb`。

## 样本与方法

- 样本 2 份：关于页 + 实验室新卡片 + 学习路线状态标签的文案；gitGator 文章成稿（已经过一轮豆包审读）。
- 两个模型拿同一份指令（`scripts/review-zh.rb` 的 INSTRUCTION）和同一份全文，各跑一次，`finish=stop`。
- 主审逐条判定：是否真问题、能否直接采纳、是否改坏原意或违反写作规则。

## 结果

两个模型的原始返回在 `docs/design/review-model-comparison/`：`about-*` 为关于页，`gg-*` 为 gitGator 成稿；`*-gemini-r2` 是按首轮意见改完后的 Gemini 复审，不计入下表。

| 指标 | 豆包 `byteplus/doubao-seed-2-1-pro-260915` | Gemini `vertex/gemini-4-hydrogen` |
|---|---|---|
| 提出条数 | 13 | 24 |
| 判为真问题 | 13 | 23 |
| 可直接采纳 | 4 | 14 |
| 改坏原意或违规 | 6 | 4 |
| 已审过的 gitGator 成稿里新发现 | 3 | 13 |

## 局限

- 单一评判（主审本人）、n=2，可能有风格偏好；没有做盲评。
- 表里的“gitGator 长文新发现”是当时的人工分类数。原始回复按编号共有豆包 3 条、Gemini 14 条建议；没有逐条记录编号建议和“新发现”分类的对应关系，不能把 13 视为 Gemini 的总建议数。
- 豆包的反复报错来自模型 id：`volcengine/doubao-seed-2.1-pro` 被 key 拦（403），`byteplus/doubao-seed-2.1-pro` 列在 `/v1/models` 却返回 404；只有 `byteplus/doubao-seed-2-1-pro-260915` 可用。脚本在失败时列出同系列放行 id，并提示放行不等于上游可用。
