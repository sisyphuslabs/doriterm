// Runs Whisper on its own thread, phrase by phrase, and starts on a phrase as soon as its speaker pauses (#749).
#pragma once
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

struct whisper_context;

struct Phrase {
  std::vector<float> samples;
  std::chrono::steady_clock::time_point spoken; // when its last voice was heard
};

struct DecoderOptions {
  std::string model;
  std::string language;
  int threads;
};

class Decoder {
 public:
  /** Loads the model on the decoder's thread, so recording starts at once. `on_text` gets words there, in order. */
  Decoder(DecoderOptions options, std::function<void(const std::string&)> on_text);
  ~Decoder();

  /** The speaker is still speaking: a first reading of the phrase so far, checked against the whole phrase later. */
  void Preview(std::vector<float> samples);
  /** The speaker pauses: this may be the whole phrase, so it is recognized before the pause is long enough to end it. */
  void Pause(std::vector<float> samples);
  /** The speaker went on after a pause. */
  void Resume();
  /** The phrase ended. */
  void Add(Phrase phrase);
  /** No more phrases follow. */
  void Finish();
  bool Failed() const { return state_.load() == State::kFailed; }
  /** Whether every phrase was decoded after Finish(). */
  bool Done() const { return state_.load() == State::kDone; }

 private:
  enum class State { kWorking, kDone, kFailed };

  State Run();
  /** Whether what is being decoded is no longer needed. */
  bool Unwanted() const { return cancelled_.load() || resumed_.load() || overtaken_.load(); }
  /** The words in `samples`, given the words before them; nothing when that failed or was no longer wanted. */
  std::optional<std::string> Decode(whisper_context* context, std::vector<float> samples, const std::string& before);

  const DecoderOptions options_;
  const std::function<void(const std::string&)> on_text_;
  std::mutex mutex_;
  std::condition_variable changed_;
  std::deque<Phrase> phrases_;
  std::vector<float> paused_; // the phrase at its latest pause; empty when there is none to look at
  std::vector<float> preview_; // the phrase so far; empty when there is none to look at
  std::vector<int> draft_; // the tokens of the latest reading of this phrase
  bool previewing_ = false;
  bool too_slow_ = false; // a preview took longer than the speech it reads, so it would only take time from the phrase
  std::atomic<bool> overtaken_{false}; // the phrase paused or ended during its preview
  bool finished_ = false;
  bool ahead_ = false; // whether a pause is being decoded, not a phrase that ended
  std::atomic<bool> resumed_{false}; // that pause did not end the phrase
  std::atomic<bool> cancelled_{false};
  std::atomic<State> state_{State::kWorking};
  std::thread worker_; // last: it uses everything above
};
