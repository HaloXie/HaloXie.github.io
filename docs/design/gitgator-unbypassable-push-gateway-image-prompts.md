# gitGator 博文配图记录

封面用一把钥匙表达「写凭据不在日常账号里」；正文用流程图解释 v3 为什么拉取直连、推送分流。拒收和结果未知的恢复步骤留在第四节，不另画一张重复的图。

## 封面：`gpt-image-2`

移交轮经已授权网关实际请求 `openai/gpt-image-2` 一次，参数 `1536x864`、`quality: high`、`n: 1`，取得 1536×864 PNG。按调用时保存的 Prompt 原样记录，不推断网关内部配置。接手轮沿用原封面，未重新生成。

```text
Create a bright, friendly hand-drawn educational editorial illustration. Use a clean very light cream background (#FFF9E9), close to white, with only barely visible paper texture. Draw confident, crisp dark ink outlines with slight natural hand-drawn irregularity. Fill shapes with clean, luminous flat colors: sky blue, warm orange, sunny yellow and mint green, using at most four main accent colors. Keep the background neutral and pale; do not put a yellow or grey wash over the colored objects. Use white highlights and minimal light contact shadows, with clear separation between objects and background. The overall feeling is fresh, welcoming and easy to understand, like a well-illustrated learning notebook. Use large simple shapes, one obvious focal point, and generous breathing room. The main relationship must remain readable at a 360px-wide thumbnail. Landscape 16:9, with safe margins on all sides. No watermark, signature or extra logo.

Avoid graphite shading, pencil hatching, crosshatching, charcoal smudges, dirty grey midtones, sepia, aged parchment, vignette, heavy shadows, dark recesses, faded colors, photorealism, glossy 3D, neon colors, decorative clutter and tiny labels. Hand-drawn means ink contours and colored fills, not a pencil sketch. Do not add people unless they explain the subject. Do not invent technical claims or numbers.

Subject: a push gateway that cannot be bypassed. Left: a simple laptop with a small friendly robot assistant beside it, holding a short stack of paper sheets it wants to send. Right: a simple cloud shape representing a remote code host. The only path between them runs through a small sturdy gatehouse in the center, guarded by a calm, friendly green alligator wearing a tiny cap. The alligator holds the only key, on a ring at its belt, and checks one sheet. One sheet carries a red warning stamp shape and is dropped into a small tray beside the gatehouse; clean sheets continue along a dotted path into the cloud. A dashed shortcut path that tries to go around the gatehouse ends at a solid wall. The laptop and the robot hold no key. The alligator is the single focal point. No text, letters or numbers anywhere. No people.
```

发布文件为 `assets/img/gitgator-unbypassable-push-gateway/cover.webp`，1200×675，62,622 字节。已打开最终 WebP：钥匙、有人把守的门和被挡住的近路均可辨认，无文字或明显裁切。封面是概念图，不表示已登录浏览器或管理员也受网关约束。

## 正文：确定性 SVG 泳道图

不调用生图模型。按 gitGator `5458820` 的 `docs/design.md` §3 核对两条路径。读路径不经网关，按 owner 从 Keychain 取只读令牌，通过 HTTPS 直连 GitHub。写路径不改 `origin`，全局 `pushInsteadOf` 交给 `git-remote-gitgator`，分成 GitHub 网关、放行主机原样推送、其他主机拒绝三路；本地路径不改写，单列而不连接到 helper。GitHub 路径先核 owner，再刷新缓存、检查，通过才转推。箭头和文字共同标示含义，不靠颜色区分结果。

可编辑源为 `assets/img/gitgator-unbypassable-push-gateway/push-gateway-flow.svg`。用 Chromium 以 1200×675 渲染，等待字体就绪，截取 SVG 元素得到同尺寸 PNG，再用仓内 `scripts/compress-images.py` 转 WebP（quality 90，移除元数据）。发布文件 `assets/img/gitgator-unbypassable-push-gateway/push-gateway-flow.webp`，1200×675，66,616 字节。已打开最终 WebP，逐条核对方向、文字、分支及边缘。
