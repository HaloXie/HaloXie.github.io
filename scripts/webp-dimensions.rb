# frozen_string_literal: true

# 读 WebP 文件头里的宽高。check-content-images.rb 与 _plugins/image-dimensions.rb 共用。
def webp_dimensions(path)
  data = path.binread
  raise "not a RIFF WebP file" unless data.byteslice(0, 4) == "RIFF" && data.byteslice(8, 4) == "WEBP"

  offset = 12
  while offset + 8 <= data.bytesize
    type = data.byteslice(offset, 4)
    size = data.byteslice(offset + 4, 4).unpack1("V")
    chunk = data.byteslice(offset + 8, size)
    raise "truncated #{type.inspect} chunk" unless chunk&.bytesize == size

    case type
    when "VP8X"
      raise "invalid VP8X chunk" if size < 10
      width = 1 + chunk.byteslice(4, 3).unpack("C3").each_with_index.sum { |byte, index| byte << (8 * index) }
      height = 1 + chunk.byteslice(7, 3).unpack("C3").each_with_index.sum { |byte, index| byte << (8 * index) }
      return [width, height]
    when "VP8 "
      signature = chunk.index("\x9d\x01\x2a".b)
      raise "invalid VP8 frame header" unless signature && signature + 7 <= chunk.bytesize
      width, height = chunk.byteslice(signature + 3, 4).unpack("v2").map { |value| value & 0x3fff }
      return [width, height]
    when "VP8L"
      raise "invalid VP8L chunk" if size < 5 || chunk.getbyte(0) != 0x2f
      bits = chunk.byteslice(1, 4).unpack1("V")
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]
    end

    offset += 8 + size + (size.odd? ? 1 : 0)
  end
  raise "missing VP8/VP8L/VP8X dimensions"
end
