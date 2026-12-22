# frozen_string_literal: true

# 中文语言审读：把文章或页面文案交给审读模型，按 AGENTS.md「中文润色」的口径返回原句、卡点和改写建议。
# 用法：ruby scripts/review-zh.rb [--model ID]... <文件>...
# 默认模型 vertex/gemini-4-hydrogen（2026-12-16 起替换豆包）；调用失败时列出同系列可用 id，不静默换模型。

require "json"
require "net/http"
require "uri"

GATEWAY = ENV.fetch("REVIEW_GATEWAY", "http://127.0.0.1:14742")
DEFAULT_MODEL = "vertex/gemini-4-hydrogen"
INSTRUCTION = <<~TEXT
  你是中文技术博客的语言审读。下面是一份完整成稿。请只检查中文表达：翻译腔、抽象名词堆叠、刻意对仗、重复总结、强行第一人称、理解顺序不顺。
  对每个问题返回：原句、读者卡在哪、具体改写或删减建议。改写用具体动作和对象，不用「落地、赋能、输出、抓手」这类抽象动词。
  没有问题的段落不用提，不凑数量，不打分，不改技术事实、数字、代码和术语。
TEXT

def usage!
  warn "用法：ruby scripts/review-zh.rb [--model ID]... <文件>..."
  exit 2
end

def body_of(path)
  File.read(path).sub(/\A---\s*\n.*?\n---\s*\n/m, "")
end

def post_json(path, payload)
  uri = URI.join(GATEWAY, path)
  Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", read_timeout: 600) do |http|
    request = Net::HTTP::Post.new(uri, "Content-Type" => "application/json")
    request.body = JSON.generate(payload)
    http.request(request)
  end
end

def available_like(model)
  family = model.split("/").last.split(/[-.]/).first(3).join("-")
  models = JSON.parse(Net::HTTP.get(URI.join(GATEWAY, "/v1/models"))).fetch("data").map { |entry| entry.fetch("id") }
  models.select { |id| id.include?(family) }
rescue StandardError => e
  ["（读取 /v1/models 失败：#{e.class}）"]
end

models = []
files = []
args = ARGV.dup
until args.empty?
  arg = args.shift
  if arg == "--model"
    models << (args.shift || usage!)
  else
    files << arg
  end
end
usage! if files.empty?
models = [DEFAULT_MODEL] if models.empty?
text = files.map { |file| body_of(file) }.join("\n\n")

failed = false
models.each do |model|
  response = post_json("/v1/chat/completions", model: model, messages: [{ role: "user", content: "#{INSTRUCTION}\n#{text}" }])
  unless response.is_a?(Net::HTTPSuccess)
    warn "#{model}: HTTP #{response.code} #{response.body.to_s[0, 200]}"
    warn "当前 key 放行的同系列 id（放行不等于上游可用，换 id 前先用本脚本试一次）：#{available_like(model).join(', ')}"
    failed = true
    next
  end
  data = JSON.parse(response.body)
  choice = data.fetch("choices").first
  puts "## #{model}（实际响应 #{data['model']}，finish=#{choice['finish_reason']}）"
  puts choice.dig("message", "content")
  puts
  failed ||= choice["finish_reason"] != "stop"
end
exit(failed ? 1 : 0)
