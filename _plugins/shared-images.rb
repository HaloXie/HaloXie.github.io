# frozen_string_literal: true

# 文章图片只发布一份，中英文页面共用。目录从磁盘读，新增文章不用再到 _config.yml 登记。
# favicons 例外：site.webmanifest 带 front matter，要由 Jekyll 渲染，见 _config.yml。
Jekyll::Hooks.register :site, :after_init do |site|
  folders = Dir.glob("assets/img/*/", base: site.source).map { |path| path.chomp("/") }
  site.config["exclude_from_localization"] |= folders - ["assets/img/favicons"]
end
