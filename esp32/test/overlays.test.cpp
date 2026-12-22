#include "device_overlays.hpp"
#include <cassert>
#include <fstream>
#include <iterator>
#include <vector>
int main(int argc, char **argv) {
    assert(argc == 3);
    std::vector<uint8_t> storage(edl::DeviceOverlays::CAPACITY), frame(51200);
    edl::DeviceOverlays overlays;
    overlays.begin(storage.data());
    auto read = [](const char *path) { std::ifstream file(path, std::ios::binary); return std::vector<uint8_t>(std::istreambuf_iterator<char>(file), {}); };
    auto sprite = read(argv[1]);
    assert(overlays.set(sprite.data(), sprite.size(), 0));
    overlays.draw(frame.data(), 0);
    assert(frame[0] == 0xf8 && frame[1] == 0x00);
    assert(frame[2] == 0 && frame[3] == 0);
    std::vector<uint8_t> nativeFrame(240 * 240 * 2);
    overlays.draw(nativeFrame.data(), 0, 240);
    assert(nativeFrame[0] == 0xf8 && nativeFrame[1] == 0x00);
    assert(nativeFrame[2] == 0 && nativeFrame[3] == 0);
    auto broken = sprite; broken[7] = broken[8] = 0;
    assert(!overlays.set(broken.data(), broken.size(), 0));
    auto timer = read(argv[2]);
    assert(overlays.set(timer.data(), timer.size(), 0));
    std::fill(frame.begin(), frame.end(), 0); overlays.draw(frame.data(), 0);
    auto initial = frame;
    std::fill(frame.begin(), frame.end(), 0); overlays.draw(frame.data(), 1100000);
    assert(initial != frame);
    timer[5] = 0; // paused rate, timer header starts after two packet bytes
    assert(overlays.set(timer.data(), timer.size(), 0));
    std::fill(frame.begin(), frame.end(), 0); overlays.draw(frame.data(), 0); initial = frame;
    std::fill(frame.begin(), frame.end(), 0); overlays.draw(frame.data(), 9000000); assert(frame == initial);
    for (size_t n = 0; n < timer.size(); ++n) assert(!overlays.set(timer.data(), n, 0));
    overlays.clear(); std::fill(frame.begin(), frame.end(), 0); overlays.draw(frame.data(), 0);
    assert(frame == std::vector<uint8_t>(51200));
}
