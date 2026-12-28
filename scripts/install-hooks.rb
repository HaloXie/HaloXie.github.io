#!/usr/bin/env ruby
# frozen_string_literal: true

# Install the repo-local pre-push hook. The machine-wide core.hooksPath hook
# runs `<git-common-dir>/hooks/pre-push` at its end (worktrees fall back to the
# main repo's), so this writes only that file and never touches core.hooksPath.
# An existing pre-push that is not ours is left alone.

require "open3"
require "pathname"

HOOK = <<~SH
  #!/bin/sh
  # Installed by scripts/install-hooks.rb: block pushes while a product has a newer minor/major release.
  extra="$(git rev-parse --path-format=absolute --git-common-dir)/hooks/pre-push.local"
  if [ -x "$extra" ]; then "$extra" "$@" || exit 1; fi
  script="$(git rev-parse --show-toplevel)/scripts/check-product-updates.rb"
  [ -f "$script" ] || exit 0
  exec ruby "$script"
SH

out, err, status = Open3.capture3("git", "rev-parse", "--path-format=absolute", "--git-common-dir", chdir: __dir__)
abort "install-hooks: git rev-parse failed: #{err.strip}" unless status.success?

hook = Pathname.new(out.strip).join("hooks", "pre-push")
if hook.file? && !hook.read.include?("Installed by scripts/install-hooks.rb")
  abort "install-hooks: #{hook} already exists with other content; merge it by hand instead of overwriting."
end

hook.dirname.mkpath
hook.write(HOOK)
hook.chmod(0o755)
puts "install-hooks: wrote #{hook}"
