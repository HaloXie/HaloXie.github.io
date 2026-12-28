# frozen_string_literal: true

require "pathname"
require_relative "../scripts/webp-dimensions"

# 给文章里的图片写上真实宽高：浏览器在图片加载前就能留好位置，
# 正文不会往下跳，点目录也不会被懒加载的图片推走。
Jekyll::Hooks.register :documents, :post_render do |document|
  next unless document.output&.include?("data-toc")

  document.output = document.output.gsub(/<img\b[^>]*>/) do |tag|
    path = tag[%r{\b(?:data-)?src="[^"]*?(/assets/img/[^"?#]+\.webp)"}, 1]
    next tag if path.nil? || tag.include?("/assets/img/avatar.webp") || path.start_with?("/assets/img/identity/")

    file = Pathname.new(document.site.source).join(path.delete_prefix("/"))
    next tag unless file.file?

    width, height = webp_dimensions(file)
    tag.gsub(/\s(?:width|height)="[^"]*"/, "")
       .sub("<img", %(<img width="#{width}" height="#{height}" style="aspect-ratio: #{width} / #{height}"))
  end
end
