#!/usr/bin/env ruby
# frozen_string_literal: true

# Check out each product's pinned release (`version` in _data/products.yml, tag
# v<version>) into the gitignored `_products/<id>/source/`. Docs, changelog and the
# lab vendor build all read this one checkout, so one deploy shows one reviewed
# version. Any failure aborts the build; no older copy is kept or reused.

require "fileutils"
require "json"
require "open3"
require "pathname"
require "shellwords"
require "yaml"

ROOT = Pathname.new(__dir__).parent
OUT = ROOT.join("_products")
EN_MARKER = /\A<!-- manual-en-version: (\d+\.\d+\.\d+) -->\s*\z/

def fail_product(id, reason)
  abort "构建失败：产品 #{id} 的钉住版本无法检出或无法生成产物。原因：#{reason}\n确认是否需要手动处理后重跑。"
end

def run!(id, *command, env: {})
  out, err, status = Open3.capture3({ "GIT_TERMINAL_PROMPT" => "0" }.merge(env), *command, chdir: ROOT.to_s)
  fail_product(id, "`#{command.join(' ')}` 退出码 #{status.exitstatus}：#{err.strip}") unless status.success?

  out
end

# Read the English manual's first-line marker; nil when the file or marker is absent.
def english_version(path)
  return nil unless path.file?

  EN_MARKER.match(path.each_line.first.to_s)&.[](1)
end

def fetch(product, labs)
  id = product.fetch("id")
  repo = product.fetch("repo")
  version = product.fetch("version").to_s
  fail_product(id, "version 应为 X.Y.Z，实际 #{version.inspect}") unless version.match?(/\A\d+\.\d+\.\d+\z/)
  tag = "v#{version}"
  target = OUT.join(id)
  FileUtils.rm_rf(target)
  source = target.join("source")
  run!(id, "git", "-c", "advice.detachedHead=false", "clone", "--quiet", "--depth", "1", "--branch", tag, repo, source.to_s)
  commit = run!(id, "git", "-C", source.to_s, "rev-parse", "HEAD").strip
  puts "#{id} 钉住 tag #{tag}（commit #{commit}）"
  puts "#{id} 源码目录 #{source}"

  [product.fetch("docs").fetch("zh-CN"), product.fetch("changelog")].each do |relative|
    fail_product(id, "#{repo}@#{tag} 缺少 #{relative}") unless source.join(relative).file?
  end

  english_path = source.join(product.fetch("docs").fetch("en"))
  release = {
    "id" => id, "repo" => repo, "tag" => tag, "version" => version, "commit" => commit,
    "english" => { "present" => english_path.file?, "version" => english_version(english_path) }
  }
  target.join("release.json").write("#{JSON.pretty_generate(release)}\n")

  # The lab build runs only once its page is registered in _data/labs.yml.
  lab = product["lab"]
  return unless lab && labs.any? { |entry| entry["id"] == lab.fetch("id") }

  run!(id, *Shellwords.split(lab.fetch("build")), env: { lab.fetch("source_env") => source.to_s })
  puts "#{id} lab #{lab.fetch('id')} vendor 构建完成"
end

products = YAML.safe_load(ROOT.join("_data/products.yml").read)
abort "构建失败：_data/products.yml 没有产品条目。" if Array(products).empty?
labs = YAML.safe_load(ROOT.join("_data/labs.yml").read).fetch("labs")
products.each { |product| fetch(product, labs) }
