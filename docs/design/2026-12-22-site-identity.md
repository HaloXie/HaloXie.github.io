# 侧栏头像与站点图标

一只趴在书上打盹的橘猫，耳边落了一片银杏叶。通过本地网关用 `gpt-image-2` 生成一次，请求 1024 × 1024、high，返回 1254 × 1254 PNG。缩小并去除元数据后导出为 `assets/img/avatar.webp`，512 × 512，98,880 字节。

## 实际使用的提示词

A square edge-to-edge hand-painted gouache illustration for a personal literary blog avatar. Intimate front close-up of one sleepy orange tabby cat resting its round head sideways just a little on its white paws on top of an open ivory book with a deep teal cloth cover. The cat has two unmistakable pointed orange ears, three dark russet forehead stripes, little closed smiling arc eyes, small dark pink triangle nose, white muzzle, and a blissful expression. A single tiny yellow ginkgo leaf has landed jauntily on its head near one ear. Warm afternoon sun kisses the fur. Beautiful blue-green deep teal background with soft dappled light, just abstract shapes. Rich burnt orange, cream, dark warm umber. Tactile brushstrokes, toothy paper, subtle dry brush edges, striking light and shadow like a vintage Japanese picture book. Simple, graphic, charming silhouette and very clear readability when reduced to 80px. Full bleed square background with NO frame. Center composition safe for circular crop, both ear tips inside the central 72 percent, face occupies most of image, paws and a sliver of the open book along the bottom. No text, no letters, no human, no glasses, no computer, no tech, no clothes, no logos, no watermark, no border.

## 标签页图标

按头像里的耳朵、额纹、笑眼和银杏叶手绘 `assets/img/favicons/favicon.svg`，用 ImageMagick 导出 96 像素 PNG、16/32/48/64 像素多尺寸 ICO、180 像素 Apple Touch 图标及 192/512 像素应用图标。512 像素版本给系统遮罩预留了边缘。已检查圆形头像裁切和 16 像素图标的辨识度。
