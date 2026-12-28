# frozen_string_literal: true

require "json"

# Render /projects/<id>/{,docs/,changelog/} for every entry in
# `_data/products.yml` from the release copy that scripts/fetch-products.rb
# wrote to `_products/<id>/`. Pages are added before Polyglot coordinates
# languages, so both languages pair through page_id like hand-written pages.
module Halo
  module ProductPages
    TITLES = {
      "hub" => { "zh-CN" => "%s", "en" => "%s" },
      "docs" => { "zh-CN" => "%s 操作手册", "en" => "%s Manual" },
      "changelog" => { "zh-CN" => "%s 更新日志", "en" => "%s Changelog" }
    }.freeze

    # Meta description; the hub uses the product's own summary.
    DESCRIPTIONS = {
      "docs" => { "zh-CN" => "%s 的安装、配置与日常使用说明。", "en" => "How to install, configure, and use %s." },
      "changelog" => { "zh-CN" => "%s 每个版本改了什么。", "en" => "What changed in each release of %s." }
    }.freeze

    module_function

    def release(site, id)
      path = File.join(site.source, "_products", id, "release.json")
      unless File.file?(path)
        raise Jekyll::Errors::FatalException,
              "products: #{path} missing; run `ruby scripts/fetch-products.rb` before building"
      end

      JSON.parse(File.read(path))
    end

    def description(product, kind, language)
      return product.fetch("locales").fetch(language).fetch("summary") if kind == "hub"

      format(DESCRIPTIONS.fetch(kind).fetch(language), product.fetch("name"))
    end

    def page(site, product, release, kind, language, content: "", source: nil)
      id = product.fetch("id")
      path = kind == "hub" ? "/projects/#{id}/" : "/projects/#{id}/#{kind}/"
      Jekyll::PageWithoutAFile.new(site, site.source, path.delete_prefix("/"), "index.md").tap do |page|
        page.content = content
        page.data.merge!(
          "layout" => "product",
          "title" => format(TITLES.fetch(kind).fetch(language), product.fetch("name")),
          "description" => description(product, kind, language),
          "lang" => language,
          "page_id" => "product-#{id}-#{kind}",
          "permalink" => path,
          "product_id" => id,
          "product_page" => kind,
          "product_release" => release,
          "product_repo_url" => product.fetch("repo").delete_suffix(".git"),
          # The tag-relative directory of the source file, for link rewriting.
          "product_source" => source,
          # Product docs are data from another repo: never evaluate them as Liquid.
          "render_with_liquid" => kind == "hub"
        )
        # Breadcrumb (_includes/topbar.html): Home > <product> > this page.
        page.data.merge!("parent_path" => "/projects/#{id}/", "parent_title" => product.fetch("name")) unless kind == "hub"
      end
    end

    def pages(site)
      Array(site.data["products"]).flat_map do |product|
        id = product.fetch("id")
        release = release(site, id)
        dir = File.join(site.source, "_products", id, "source")
        manual_en = File.join(dir, product.fetch("docs").fetch("en"))
        changelog = File.read(File.join(dir, product.fetch("changelog")))
        manual_zh = File.read(File.join(dir, product.fetch("docs").fetch("zh-CN")))

        %w[zh-CN en].flat_map do |language|
          manual = if language == "en"
                     File.file?(manual_en) ? File.read(manual_en) : ""
                   else
                     manual_zh
                   end
          [
            page(site, product, release, "hub", language),
            page(site, product, release, "docs", language, content: manual,
                                                         source: File.dirname(product.fetch("docs").fetch(language))),
            page(site, product, release, "changelog", language, content: changelog,
                                                              source: File.dirname(product.fetch("changelog")))
          ]
        end
      end
    end

    TOC_TITLES = { "zh-CN" => "目录", "en" => "Contents" }.freeze

    # Manuals get their contents (h2 links) right under the title, above the body.
    def add_toc(html, language)
      items = html.scan(%r{<h2 id="([^"]+)">(.*?)</h2>}m).map do |id, text|
        %(<a href="##{id}">#{text.gsub(/<[^>]+>/, "")}</a>)
      end
      return html if items.empty?

      toc = %(<nav class="product-toc" aria-label="#{TOC_TITLES.fetch(language)}">) +
            %(<h2 class="product-toc__title">#{TOC_TITLES.fetch(language)}</h2>#{items.join}</nav>)
      html.sub(%r{</h1>}) { "</h1>#{toc}" }.then { |out| out.include?(toc) ? out : toc + out }
    end

    # GitHub links to the product's own manual (any ref) stay on this site, anchor kept;
    # each manual file maps to its own language's page. They are written as ferh=,
    # Polyglot's static_href output, so English pages do not re-prefix them with /en/.
    # Repo-relative links in the release docs point at files in the product repo,
    # so they become blob links pinned to the same tag. Anchors and other absolute URLs stay.
    def rewrite_links(html, release, source, docs)
      repo = release.fetch("repo").delete_suffix(".git")
      id = release.fetch("id")
      manuals = docs.to_h { |language, path| [path, "#{language == 'en' ? '/en' : ''}/projects/#{id}/docs/"] }
      html = html.gsub(%r{\shref="#{Regexp.escape(repo)}/blob/[^/"]+/([^"#]+)(#[^"]*)?"}) do
        manual = manuals[Regexp.last_match(1)]
        manual ? %( ferh="#{manual}#{Regexp.last_match(2)}") : Regexp.last_match(0)
      end
      base = "#{repo}/blob/#{release.fetch('tag')}/"
      html.gsub(/(\s(?:href|src)=")([^"]*)"/) do
        attribute = Regexp.last_match(1)
        target = Regexp.last_match(2)
        next "#{attribute}#{target}\"" if target.empty? || target.start_with?("#", "/") || target.match?(/\A[a-z][a-z0-9+.-]*:/i)

        path = File.expand_path(target, "/#{source}").delete_prefix("/")
        "#{attribute}#{base}#{path}\""
      end
    end
  end
end

# Run before Polyglot's own :post_read coordination hook (normal priority).
Jekyll::Hooks.register :site, :post_read, priority: :high do |site|
  site.pages.concat(Halo::ProductPages.pages(site))
end

Jekyll::Hooks.register :pages, :post_convert do |page|
  source = page.data["product_source"]
  next unless source

  product = page.site.data["products"].find { |entry| entry["id"] == page.data["product_id"] }
  page.content = Halo::ProductPages.rewrite_links(page.content, page.data.fetch("product_release"), source,
                                                  product.fetch("docs"))
  page.content = Halo::ProductPages.add_toc(page.content, page.data.fetch("lang")) if page.data["product_page"] == "docs"
end
