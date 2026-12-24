// Cuts the audio into phrases from the voice detector's probabilities, one 32 ms window at a time (#749).
#pragma once
#include "audio-input.h"
#include <algorithm>
#include <optional>
#include <vector>

class Phrases {
 public:
  /** Takes one window; returns a phrase when this window ended one. */
  std::optional<std::vector<float>> Add(const float* window, float probability) {
    samples_.insert(samples_.end(), window, window + kWindow);
    probabilities_.push_back(probability);
    // The lower bar inside a phrase keeps a soft syllable from ending it.
    const bool voice = probability >= (voiced_ >= kMinVoiced ? 0.35f : 0.5f);
    if (voice) {
      voiced_++;
      quiet_ = 0;
    } else {
      quiet_++;
    }
    if (voiced_ < kMinVoiced) {
      if (quiet_ > kPad) {
        voiced_ = 0; // a click, not a voice
        Drop(probabilities_.size() - kPad);
      }
      return std::nullopt;
    }
    if (quiet_ < kPause) return std::nullopt;
    return Take(Spoken());
  }

  /** The phrase being spoken, as Add() would return it if the voice stays silent from now on. */
  std::vector<float> SoFar() const { return {samples_.begin(), samples_.begin() + Offset(Spoken())}; }
  /** How many samples SoFar() holds. */
  size_t Length() const { return Spoken() * kWindow; }
  /** Whether SoFar() already holds the silence kept after a phrase. */
  bool Pausing() const { return Speaking() && quiet_ >= kTail; }

  /** What was being said when the audio ended. */
  std::optional<std::vector<float>> Finish() {
    if (!Speaking()) return std::nullopt;
    return Take(Spoken());
  }

  /** Whether the last window belongs to a phrase that has not ended. */
  bool Speaking() const { return voiced_ >= kMinVoiced; }
  /** Whether the last window was voice rather than the pause after it. */
  bool Voice() const { return Speaking() && quiet_ == 0; }

 private:
  static constexpr size_t kMinVoiced = 6;   // 192 ms
  static constexpr size_t kPad = 9;         // 288 ms kept before a phrase
  // 128 ms kept after it. Its recognition starts once this much is quiet, so more delays the words; on 96 recordings
  // 288 ms had 6.5% wrong characters and 128 ms has 6.6%.
  static constexpr size_t kTail = 4;
  static constexpr size_t kPause = 19;      // 608 ms

  static std::ptrdiff_t Offset(size_t windows) { return static_cast<std::ptrdiff_t>(windows * kWindow); }
  /** The phrase's windows, with at most kTail of the silence after its last voice. */
  size_t Spoken() const { return probabilities_.size() - quiet_ + std::min(quiet_, kTail); }

  void Drop(size_t windows) {
    samples_.erase(samples_.begin(), samples_.begin() + Offset(windows));
    probabilities_.erase(probabilities_.begin(), probabilities_.begin() + static_cast<std::ptrdiff_t>(windows));
  }

  std::vector<float> Take(size_t windows) {
    std::vector<float> phrase(samples_.begin(), samples_.begin() + Offset(windows));
    Drop(windows);
    voiced_ = quiet_ = 0;
    return phrase;
  }

  std::vector<float> samples_;
  std::vector<float> probabilities_;
  size_t voiced_ = 0;
  size_t quiet_ = 0;
};
