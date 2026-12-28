#!/usr/bin/env ruby
# frozen_string_literal: true

# Local pre-push check (installed by scripts/install-hooks.rb): compare each
# product's pinned version in _data/products.yml with its newest release tag.
# Equal or patch-behind passes; minor/major behind or an unknown latest blocks.
# CI never runs this: deploys only build the pinned, reviewed version.

require "open3"
require "pathname"
require "yaml"
require_relative "product-versions"

ROOT = Pathname.new(__dir__).parent

blocked = false
YAML.safe_load(ROOT.join("_data/products.yml").read).each do |product|
  out, err, status = Open3.capture3({ "GIT_TERMINAL_PROMPT" => "0" }, "git", "ls-remote", "--tags", "--refs", product.fetch("repo"))
  error = status.success? ? nil : "git ls-remote 退出码 #{status.exitstatus}：#{err.strip.lines.last&.strip}"
  level, message = ProductVersions.verdict(product.fetch("name"), product.fetch("version"), out, error: error)
  blocked ||= level == :block
  warn message
end
exit(blocked ? 1 : 0)
