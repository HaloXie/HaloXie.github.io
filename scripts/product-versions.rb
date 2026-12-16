# frozen_string_literal: true

# Compare a product's pinned (reviewed) version with its newest release tag.
# Pure functions over `git ls-remote --tags` output, so the tests need no network.
module ProductVersions
  RELEASE_TAG = %r{\Arefs/tags/v(\d+)\.(\d+)\.(\d+)\z}
  WAYS_OUT = "审过内容后更新 _data/products.yml，或用 git push --no-verify 跳过"

  module_function

  # Newest vX.Y.Z tag in ls-remote output as [x, y, z]; pre-releases are ignored.
  def latest(ls_remote)
    ls_remote.lines.filter_map do |line|
      match = RELEASE_TAG.match(line.split("\t", 2).last.to_s.strip)
      match && match.captures.map(&:to_i)
    end.max
  end

  # [:pass | :notice | :block, message]. `error` is why ls-remote itself failed.
  def verdict(name, pinned, ls_remote, error: nil)
    return [:block, "产品 #{name} 查不到最新版本（#{error}）：#{WAYS_OUT}"] if error

    newest = latest(ls_remote)
    return [:block, "产品 #{name} 查不到最新版本（远端没有 vX.Y.Z tag）：#{WAYS_OUT}"] unless newest

    have = pinned.to_s.split(".").map(&:to_i)
    newest_tag = "v#{newest.join('.')}"
    return [:pass, "产品 #{name} 停在最新版 v#{pinned}"] if have == newest
    return [:block, "产品 #{name} 钉住的 v#{pinned} 比远端最新 #{newest_tag} 还新：#{WAYS_OUT}"] if (have <=> newest) == 1
    return [:notice, "产品 #{name} 已发 #{newest_tag}，博客停在 v#{pinned}（只差 patch，不拦）"] if have.first(2) == newest.first(2)

    [:block, "产品 #{name} 已发 #{newest_tag}，博客停在 v#{pinned}：#{WAYS_OUT}"]
  end
end
