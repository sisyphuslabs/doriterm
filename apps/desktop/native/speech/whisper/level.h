// Raises quiet audio: the voice detector misses soft speech, and Whisper hears absolute level, so it mishears it (#749).
#pragma once
#include <algorithm>
#include <cmath>
#include <vector>

/** What raises a peak to half of full scale. Louder audio stays as it is, and noise is raised 32 times at most. */
inline float GainFor(float peak) { return std::clamp(0.5f / std::max(peak, 1e-6f), 1.0f, 32.0f); }

inline float Peak(const std::vector<float>& samples) {
  float peak = 0.0f;
  for (const float sample : samples) peak = std::max(peak, std::abs(sample));
  return peak;
}

inline void Amplify(std::vector<float>& samples, float gain) {
  for (float& sample : samples) sample *= gain;
}

/** The level of audio still arriving: rises at once with a louder sound, and halves in about 7 s of quiet. */
class Level {
 public:
  void Raise(std::vector<float>& chunk) {
    peak_ = std::max(Peak(chunk), peak_ * 0.99f);
    Amplify(chunk, GainFor(peak_));
  }

 private:
  float peak_ = 0.0f;
};
