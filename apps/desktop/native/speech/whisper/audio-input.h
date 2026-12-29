// Where speech-whisper hears from: the default microphone, or a recording that stands in for it in tests (#749).
#pragma once
#include <cstddef>
#include <memory>
#include <string>
#include <vector>

constexpr int kSampleRate = 16000;
/** The voice detector's window: 32 ms. */
constexpr size_t kWindow = 512;
/** One read: three windows, 96 ms. */
constexpr size_t kChunk = 3 * kWindow;

class AudioInput {
 public:
  virtual ~AudioInput() = default; // closes the device
  /** Waits for the next kChunk samples (16 kHz mono, -1 to 1); false when the device stopped delivering. */
  virtual bool Read(std::vector<float>& chunk) = 0;
};

/** Null when there is no microphone or it can't be opened. */
std::unique_ptr<AudioInput> OpenMicrophone();

/**
 * A 16 kHz mono WAV (16-bit or float samples), delivered at the speed it was spoken and followed by silence, as a
 * microphone would. Null when the file is anything else.
 */
std::unique_ptr<AudioInput> OpenRecording(const std::string& path);
