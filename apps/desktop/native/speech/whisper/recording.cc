#include "audio-input.h"
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iterator>
#include <thread>

namespace {

class Recording : public AudioInput {
 public:
  explicit Recording(std::vector<float> samples) : samples_(std::move(samples)) {}

  bool Read(std::vector<float>& chunk) override {
    due_ += std::chrono::microseconds(kChunk * 1000000 / kSampleRate);
    std::this_thread::sleep_until(due_);
    chunk.assign(kChunk, 0.0f);
    const size_t count = std::min(kChunk, samples_.size() - next_);
    std::copy_n(samples_.begin() + static_cast<std::ptrdiff_t>(next_), count, chunk.begin());
    next_ += count;
    return true;
  }

 private:
  std::vector<float> samples_;
  size_t next_ = 0;
  std::chrono::steady_clock::time_point due_ = std::chrono::steady_clock::now();
};

template <typename T>
T At(const std::vector<char>& bytes, size_t offset) {
  T value;
  std::memcpy(&value, bytes.data() + offset, sizeof(T));
  return value;
}

} // namespace

std::unique_ptr<AudioInput> OpenRecording(const std::string& path) {
  std::ifstream file(path, std::ios::binary);
  const std::vector<char> bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
  if (bytes.size() < 12 || std::memcmp(bytes.data(), "RIFF", 4) || std::memcmp(bytes.data() + 8, "WAVE", 4)) return nullptr;
  bool pcm16 = false, float32 = false;
  for (size_t at = 12; at + 8 <= bytes.size();) {
    const size_t body = at + 8;
    const size_t size = std::min<size_t>(At<uint32_t>(bytes, at + 4), bytes.size() - body);
    if (!std::memcmp(bytes.data() + at, "fmt ", 4) && size >= 16) {
      const bool mono16k = At<uint16_t>(bytes, body + 2) == 1 && At<uint32_t>(bytes, body + 4) == kSampleRate;
      const auto format = At<uint16_t>(bytes, body), bits = At<uint16_t>(bytes, body + 14);
      pcm16 = mono16k && format == 1 && bits == 16;
      float32 = mono16k && format == 3 && bits == 32;
    } else if (!std::memcmp(bytes.data() + at, "data", 4)) {
      if (!pcm16 && !float32) return nullptr;
      std::vector<float> samples(size / (pcm16 ? 2 : 4));
      for (size_t i = 0; i < samples.size(); i++)
        samples[i] = pcm16 ? static_cast<float>(At<int16_t>(bytes, body + 2 * i)) / 32768.0f : At<float>(bytes, body + 4 * i);
      return std::make_unique<Recording>(std::move(samples));
    }
    at = body + size + (size & 1);
  }
  return nullptr;
}
