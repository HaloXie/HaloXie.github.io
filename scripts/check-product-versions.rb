#!/usr/bin/env ruby
# frozen_string_literal: true

# After the build, every product part must show the pinned version from
# _data/products.yml: the checkout fetch-products.rb made, the rendered hub /
# manual / changelog pages in both languages, and the lab vendor VERSION file.
# The English manual marker is not gated; its lag shows as a notice on the page.

require "json"
require "nokogiri"
require "pathname"
require "yaml"

ROOT = Pathname.new(__dir__).parent
SITE = ROOT.join("_site")

products = YAML.safe_load(ROOT.join("_data/products.yml").read)
lab_ids = YAML.safe_load(ROOT.join("_data/labs.yml").read).fetch("labs").map { |lab| lab.fetch("id") }
errors = []

products.each do |product|
  id = product.fetch("id")
  pinned = "v#{product.fetch('version')}"
  parts = {}

  release_path = ROOT.join("_products", id, "release.json")
  parts["检出 #{release_path.relative_path_from(ROOT)}"] = release_path.file? ? JSON.parse(release_path.read).fetch("tag") : nil

  ["", "/en"].product(["", "docs/", "changelog/"]).each do |prefix, page|
    url = "#{prefix}/projects/#{id}/#{page}"
    file = SITE.join("#{url.delete_prefix('/')}index.html")
    shown = file.file? ? Nokogiri::HTML(file.read).css("[data-product-version]").map { |node| node["data-product-version"] } : []
    parts["页面 #{url}"] = shown.length == 1 ? shown.first : "显示 #{shown.length} 处版本"
  end

  lab = product["lab"]
  if lab && lab_ids.include?(lab.fetch("id"))
    version_file = SITE.join("labs", lab.fetch("id"), "vendor", "VERSION")
    parts["lab #{version_file.relative_path_from(ROOT)}"] = version_file.file? ? version_file.read.strip : nil
  end

  parts.each do |part, version|
    errors << "#{id}: #{part} 是 #{version || '缺失'}，钉住的是 #{pinned}" unless version == pinned
  end
end

abort "产品版本一致性检查失败：\n#{errors.join("\n")}\n先跑 ruby scripts/fetch-products.rb 再构建；仍不一致就确认是否需要手动处理。" unless errors.empty?
puts "Product version check passed: #{products.length} product(s) match their pinned versions."
