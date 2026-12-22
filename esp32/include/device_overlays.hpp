#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace edl {
// Validated RLE sprites and timer glyphs; no full-screen RGBA allocation needed.
class DeviceOverlays {
public:
	static constexpr size_t CAPACITY = 60 * 1024;
	void begin(uint8_t* storage) {
		data = storage;
	}

	void clear() {
		length = 0;
	}

	bool set(const uint8_t* input, size_t size, uint64_t nowUs) {
		if (!data || size > CAPACITY || !walk(input, size, nullptr, 0)) {
			return false;
		}
		memcpy(data, input, size);
		length = size;
		startedUs = nowUs;
		return true;
	}

	void draw(uint8_t* frame, uint64_t nowUs, int frameSize = 160) const {
		if (length) {
			walk(data, length, frame, (nowUs - startedUs) / 1000, frameSize);
		}
	}

private:
	uint8_t* data = nullptr;
	size_t length = 0;
	uint64_t startedUs = 0;
	static uint16_t u16(const uint8_t* p) {
		return p[0] | (uint16_t(p[1]) << 8);
	}

	static uint32_t u32(const uint8_t* p) {
		return u16(p) | (uint32_t(u16(p + 2)) << 16);
	}

	static uint64_t u64(const uint8_t* p) {
		return u32(p) | (uint64_t(u32(p + 4)) << 32);
	}

	static bool validRuns(const uint8_t* p, size_t bytes, size_t pixels, size_t stride) {
		if (bytes % (2 + stride)) {
			return false;
		}
		size_t total = 0;
		for (size_t i = 0; i < bytes; i += 2 + stride) {
			const uint16_t count = u16(p + i);
			if (!count || count > pixels - total) {
				return false;
			}
			total += count;
		}
		return total == pixels;
	}

	static void blendAt(uint8_t* frame, int frameSize, int x, int y, const uint8_t* rgba, unsigned mask) {
		const unsigned a = (unsigned(rgba[3]) * mask + 127) / 255;
		if (!a) {
			return;
		}
		uint8_t* pixel = frame + (y * frameSize + x) * 2;
		const unsigned packed = (unsigned(pixel[0]) << 8) | pixel[1];
		const unsigned r = (rgba[0] * a + ((packed >> 11) * 255 / 31) * (255 - a) + 127) / 255;
		const unsigned g = (rgba[1] * a + (((packed >> 5) & 63) * 255 / 63) * (255 - a) + 127) / 255;
		const unsigned b = (rgba[2] * a + ((packed & 31) * 255 / 31) * (255 - a) + 127) / 255;
		const uint16_t result = ((r * 31 + 127) / 255 << 11) | ((g * 63 + 127) / 255 << 5) | ((b * 31 + 127) / 255);
		pixel[0] = result >> 8;
		pixel[1] = result;
	}

	static void blend(uint8_t* frame, int frameSize, int x, int y, const uint8_t* rgba, unsigned mask = 255) {
		if (x < 0 || x >= 160 || y < 0 || y >= 160) {
			return;
		}
		const int left = x * frameSize / 160;
		const int right = (x + 1) * frameSize / 160;
		const int top = y * frameSize / 160;
		const int bottom = (y + 1) * frameSize / 160;
		for (int py = top; py < bottom; ++py) {
			for (int px = left; px < right; ++px) {
				blendAt(frame, frameSize, px, py, rgba, mask);
			}
		}
	}

	static bool walk(const uint8_t* input, size_t size, uint8_t* frame, uint64_t elapsedMs, int frameSize = 160) {
		if (size < 2 || input[0] != 1 || input[1] > 8) {
			return false;
		}
		size_t offset = 2;
		for (unsigned entry = 0; entry < input[1]; ++entry) {
			if (offset >= size) {
				return false;
			}
			const uint8_t* h = input + offset;
			if (h[0] == 0) {
				if (size - offset < 5) {
					return false;
				}
				const size_t bytes = u32(h + 1);
				offset += 5;
				if (bytes > size - offset || !validRuns(input + offset, bytes, 25600, 4)) {
					return false;
				}
				if (frame) {
					unsigned pixel = 0;
					for (size_t i = 0; i < bytes; i += 6) {
						const uint8_t* run = input + offset + i;
						const unsigned end = pixel + u16(run);
						if (!run[5]) {
							pixel = end;
						} else {
							for (; pixel < end; ++pixel) {
								blend(frame, frameSize, pixel % 160, pixel / 160, run + 2);
							}
						}
					}
				}
				offset += bytes;
			} else if (h[0] == 1) {
				if (size - offset < 30 || h[1] > 2 || h[2] > 1 || (h[3] != 0 && h[3] != 1 && h[3] != 255) ||
					h[28] == 0 || h[28] > 77 || h[29] > 1 || u64(h + 4) > 1000000000000000ULL) {
					return false;
				}
				offset += 30;
				const uint8_t* glyph[11];
				unsigned widths[11];
				size_t lengths[11];
				for (unsigned i = 0; i < 11; ++i) {
					if (size - offset < 3) {
						return false;
					}
					widths[i] = input[offset];
					lengths[i] = u16(input + offset + 1);
					offset += 3;
					if (!widths[i] || widths[i] > 80 || lengths[i] > size - offset ||
						!validRuns(input + offset, lengths[i], widths[i] * h[28], 1)) {
						return false;
					}
					glyph[i] = input + offset;
					offset += lengths[i];
				}
				if (!frame) {
					continue;
				}
				const uint64_t delayMs = u64(h + 12);
				const uint64_t elapsed = elapsedMs > delayMs ? elapsedMs - delayMs : 0;
				uint64_t value = u64(h + 4);
				if (h[3] == 1) {
					value += elapsed;
				} else if (h[3] == 255) {
					value = value > elapsed ? value - elapsed : 0;
				}
				const uint64_t seconds = (value + (h[29] ? 999 : 0)) / 1000;
				char text[40];
				if (h[2]) {
					snprintf(text,
						sizeof(text),
						"%02llu:%02u:%02u",
						(unsigned long long)(seconds / 3600),
						unsigned(seconds / 60 % 60),
						unsigned(seconds % 60));
				} else {
					snprintf(
						text, sizeof(text), "%02llu:%02u", (unsigned long long)(seconds / 60), unsigned(seconds % 60));
				}
				unsigned fullWidth = 0;
				for (const char* c = text; *c; ++c) {
					fullWidth += widths[*c == ':' ? 10 : *c - '0'];
				}
				const int width = std::min<unsigned>(136, fullWidth);
				const int height = h[28] + 8;
				const int top = h[1] == 0 ? 8 : h[1] == 2 ? 152 - height : (160 - height) / 2;
				for (int y = std::max(8, top); y < std::min(152, top + height); ++y) {
					for (int x = (160 - width - 8) / 2; x < (160 + width + 8) / 2; ++x) {
						blend(frame, frameSize, x, y, h + 24);
					}
				}
				unsigned advance = 0;
				for (const char* c = text; *c; ++c) {
					const unsigned i = *c == ':' ? 10 : *c - '0';
					unsigned pixel = 0;
					for (size_t r = 0; r < lengths[i]; r += 3) {
						const unsigned end = pixel + u16(glyph[i] + r);
						for (; pixel < end; ++pixel) {
							const int y = top + 4 + pixel / widths[i];
							const int x = (160 - width) / 2 + (advance + pixel % widths[i]) * width / fullWidth;
							if (y >= 8 && y < 152) {
								blend(frame, frameSize, x, y, h + 20, glyph[i][r + 2]);
							}
						}
					}
					advance += widths[i];
				}
			} else {
				return false;
			}
		}
		return offset == size;
	}
};
}  // namespace edl
