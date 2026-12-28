#!/usr/bin/env ruby
# frozen_string_literal: true

require_relative "product-versions"

# Fake `git ls-remote --tags --refs` output; pre-release tags must be ignored.
def ls_remote(*tags)
  (tags + ["v9.9.9-rc.1"]).map { |tag| "0000000000000000000000000000000000000000\trefs/tags/#{tag}\n" }.join
end

cases = {
  "equal" => [ls_remote("v0.2.0", "v0.2.1"), nil, :pass],
  "patch behind" => [ls_remote("v0.2.1", "v0.2.3"), nil, :notice],
  "minor behind" => [ls_remote("v0.2.1", "v0.3.0"), nil, :block],
  "major behind" => [ls_remote("v0.2.1", "v1.0.0"), nil, :block],
  "unknown: ls-remote failed" => ["", "git ls-remote 退出码 128：Repository not found", :block],
  "unknown: no release tag" => [ls_remote, nil, :block]
}

failures = cases.filter_map do |name, (output, error, expected)|
  level, message = ProductVersions.verdict("gitGator", "0.2.1", output, error: error)
  puts "#{name}: #{level} | #{message}"
  "#{name}: expected #{expected.inspect}, got #{level.inspect}" unless level == expected
end

abort failures.join("\n") unless failures.empty?
puts "Product version tests passed (#{cases.size} cases)."
