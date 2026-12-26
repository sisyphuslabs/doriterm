// The default microphone through waveIn: WAVE_MAPPER follows the Windows default and converts to 16 kHz mono.
#define NOMINMAX
#include "audio-input.h"
#include <windows.h>
#include <mmsystem.h>
#include <array>

namespace {

/** About 1.5 s of buffers, so a busy PC loses no words. */
constexpr size_t kBuffers = 16;
/** A microphone that was unplugged stops filling buffers and reports nothing else. */
constexpr DWORD kStalledMs = 2000;

class Microphone : public AudioInput {
 public:
  ~Microphone() override {
    if (device_) {
      waveInReset(device_);
      for (WAVEHDR& header : headers_) waveInUnprepareHeader(device_, &header, sizeof(header));
      waveInClose(device_);
    }
    if (filled_) CloseHandle(filled_);
  }

  bool Open() {
    filled_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!filled_) return false;
    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_PCM;
    format.nChannels = 1;
    format.nSamplesPerSec = kSampleRate;
    format.wBitsPerSample = 16;
    format.nBlockAlign = 2;
    format.nAvgBytesPerSec = kSampleRate * 2;
    if (waveInOpen(&device_, WAVE_MAPPER, &format, reinterpret_cast<DWORD_PTR>(filled_), 0, CALLBACK_EVENT) !=
        MMSYSERR_NOERROR) {
      device_ = nullptr;
      return false;
    }
    for (size_t i = 0; i < kBuffers; i++) {
      headers_[i].lpData = reinterpret_cast<LPSTR>(samples_[i].data());
      headers_[i].dwBufferLength = static_cast<DWORD>(sizeof(samples_[i]));
      if (waveInPrepareHeader(device_, &headers_[i], sizeof(WAVEHDR)) != MMSYSERR_NOERROR ||
          waveInAddBuffer(device_, &headers_[i], sizeof(WAVEHDR)) != MMSYSERR_NOERROR)
        return false;
    }
    return waveInStart(device_) == MMSYSERR_NOERROR;
  }

  bool Read(std::vector<float>& chunk) override {
    WAVEHDR& header = headers_[next_];
    // The driver sets the flag from its own thread, before it signals the event.
    while (!(static_cast<volatile DWORD&>(header.dwFlags) & WHDR_DONE))
      if (WaitForSingleObject(filled_, kStalledMs) != WAIT_OBJECT_0) return false;
    chunk.assign(kChunk, 0.0f);
    for (size_t i = 0; i < header.dwBytesRecorded / 2; i++)
      chunk[i] = static_cast<float>(samples_[next_][i]) / 32768.0f;
    if (waveInAddBuffer(device_, &header, sizeof(header)) != MMSYSERR_NOERROR) return false;
    next_ = (next_ + 1) % kBuffers;
    return true;
  }

 private:
  HWAVEIN device_ = nullptr;
  HANDLE filled_ = nullptr;
  std::array<std::array<short, kChunk>, kBuffers> samples_{};
  std::array<WAVEHDR, kBuffers> headers_{};
  size_t next_ = 0;
};

} // namespace

std::unique_ptr<AudioInput> OpenMicrophone() {
  auto microphone = std::make_unique<Microphone>();
  if (!microphone->Open()) return nullptr;
  return microphone;
}
