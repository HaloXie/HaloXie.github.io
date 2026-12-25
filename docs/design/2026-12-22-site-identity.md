# 侧栏头像与站点图标

2026 年 12 月 25 日更新。原先的卡通猫图标辨识度高，但会削弱技术博客的正式感。这次改为一套确定性几何标记，以大写 H 与 X 的交叠结构表达站点名称。深海军蓝底、白色主体、青绿色与琥珀色斜线在深浅主题和小尺寸下都保持清楚，标记不包含人物表情、文字或装饰性角色。

唯一源文件是 `assets/img/favicons/favicon.svg`。头像和 favicon 的 PNG / WebP / ICO 文件均从该 SVG 导出，避免不同入口出现两套图形。头像使用 512 × 512 WebP，标签页图标包含 SVG、96 × 96 PNG、180 × 180 Apple Touch Icon、192 × 192 与 512 × 512 Web App 图标，以及 16 / 32 / 48 / 64 多尺寸 ICO。

本次没有可用的内置图片生成入口，本地图像网关返回 `401 virtual key required`，因此这套图标采用确定性 SVG 绘制，不声称由 `gpt-image-2` 生成。已检查 16px 预览、各文件尺寸、`git diff --check` 和 `ruby scripts/check-content-images.rb`。
