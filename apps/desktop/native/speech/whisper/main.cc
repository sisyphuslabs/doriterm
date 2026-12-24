// speech-whisper: dictation in a language Windows has no recognizer for (#749). One process per dictation: it records
// the microphone, cuts the speech into phrases, recognizes each with Whisper on this PC, and exits, which frees the
// model's memory. The app starts it and reads it (src/main).
//
//   speech-whisper --model <ggml file> --vad <ggml Silero file> --lang ko [--threads <n>] [--wav <recording>]
// Without --threads it picks their number for this PC (Threads).
//
// stdin: "stop" (no more audio, finish the words) or "abort"; a closed stdin aborts, so it never outlives the app.
// stdout: one JSON event per line, the ones speech-win.cc emits, with exactly one "end" last.
// stderr: technical text and timings, never spoken words. No audio is saved.
#include "audio-input.h"
#include "decoder.h"
#include "level.h"
#include "phrases.h"
#include "process.h"
#include <ggml-backend.h>
#include <whisper.h>
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;

// The endpointing speech-win.cc and speech.mm use.
constexpr milliseconds kNoSpeech{8000}, kEndAfterSpeech{1500}, kLongestSession{60000};
// A phrase is previewed from this much speech on, and again after each further step.
constexpr size_t kFirstPreview = 3 * kSampleRate, kPreviewStep = 2 * kSampleRate; // samples
constexpr size_t kLongestText = 10000; // characters the page accepts

enum class Command { kListen, kStop, kAbort };
static std::atomic<Command> command{Command::kListen};

static void Emit(const std::string& fields) {
  static std::mutex mutex;
  std::lock_guard lock(mutex);
  std::printf("{\"kind\":%s}\n", fields.c_str());
  std::fflush(stdout);
}

static void EmitResult(const std::string& text, bool final) {
  std::string escaped;
  for (const char c : text) {
    if (c == '"' || c == '\\') escaped += '\\';
    escaped += static_cast<unsigned char>(c) < 0x20 ? ' ' : c;
  }
  Emit("\"result\",\"text\":\"" + escaped + "\",\"final\":" + (final ? "true" : "false"));
}

/** The words so far, written by the decoder's thread and read after it is done. */
class Transcript {
 public:
  void Add(const std::string& words) {
    const size_t first = words.find_first_not_of(" \n");
    if (first == std::string::npos) return;
    if (!text_.empty()) text_ += ' ';
    text_ += words.substr(first, words.find_last_not_of(" \n") - first + 1);
    EmitResult(text_, false);
  }
  const std::string& Text() const { return text_; }

 private:
  std::string text_;
};

static void ReadCommands() {
  for (std::string line; std::getline(std::cin, line);) {
    if (line.rfind("stop", 0) == 0 && command.load() == Command::kListen) command.store(Command::kStop);
    if (line.rfind("abort", 0) == 0) break;
  }
  command.store(Command::kAbort);
}

/**
 * One thread per physical core, and on arm64 one core stays free for the rest of Windows: every thread waits for the
 * slowest, so one that has to share its core delays the words. Of 24 recordings on 4 arm64 cores, 3 threads had all
 * within 2 s and 4 threads 18.
 */
static int Threads() {
  const int cores = PhysicalCores();
#if defined(_M_ARM64) || defined(__aarch64__)
  return cores > 3 ? cores - 1 : cores;
#else
  return cores;
#endif
}

/** Runs one dictation; returns the error code to report, or null when it ended with a final result. */
static const char* Dictate(std::map<std::string, std::string>& options) {
  const int threads = options.count("--threads") ? std::atoi(options["--threads"].c_str()) : Threads();
  if (threads < 1 || whisper_lang_id(options["--lang"].c_str()) < 0) return "service";
  // Only the CPU backends beside this program, never a DLL from the current directory.
  ggml_backend_load_all_from_path(ProgramDirectory().c_str());
  if (!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU)) return "service";
  whisper_vad_context_params detector_options = whisper_vad_default_context_params();
  detector_options.n_threads = 1;
  const std::unique_ptr<whisper_vad_context, decltype(&whisper_vad_free)> detector(
      whisper_vad_init_from_file_with_params(options["--vad"].c_str(), detector_options), whisper_vad_free);
  if (!detector) return "service";
  whisper_vad_reset_state(detector.get()); // a new context's memory is not cleared

  std::unique_ptr<AudioInput> input =
      options.count("--wav") ? OpenRecording(options["--wav"]) : OpenMicrophone();
  if (!input) return "audio-capture";
  Emit("\"start\"");
  Transcript transcript;
  Decoder decoder({options["--model"], options["--lang"], threads},
                  [&transcript](const std::string& words) { transcript.Add(words); });

  Phrases phrases;
  Level level;
  // Silence is counted in the audio: a PC that stands still for a moment has not heard any.
  milliseconds listened{0}, voiced{0};
  auto spoken = Clock::now();
  bool heard = false, paused = false;
  size_t previewed = 0;
  std::vector<float> chunk, raised;
  while (true) {
    if (command.load() == Command::kAbort) return "aborted";
    if (decoder.Failed()) return "service";
    if (!input->Read(chunk)) return "audio-capture";
    raised = chunk;
    level.Raise(raised);
    if (!whisper_vad_detect_speech_no_reset(detector.get(), raised.data(), static_cast<int>(raised.size())))
      return "service";
    const auto now = Clock::now();
    listened += milliseconds(static_cast<int>(kChunk) * 1000 / kSampleRate);
    const float* probabilities = whisper_vad_probs(detector.get());
    for (size_t i = 0; i < kChunk / kWindow; i++) {
      auto phrase = phrases.Add(chunk.data() + i * kWindow, probabilities[i]);
      if (phrases.Voice()) {
        spoken = now;
        voiced = listened;
      }
      if (phrase) {
        decoder.Add({std::move(*phrase), spoken});
        previewed = 0;
      }
      if (phrases.Voice() && phrases.Length() >= std::max(kFirstPreview, previewed + kPreviewStep)) {
        previewed = phrases.Length();
        decoder.Preview(phrases.SoFar());
      }
      if (phrases.Pausing() == paused) continue;
      paused = !paused;
      if (paused) decoder.Pause(phrases.SoFar());
      else if (!phrase) decoder.Resume();
    }
    if (!heard && phrases.Speaking()) {
      heard = true;
      Emit("\"speechstart\"");
    }
    if (!heard && listened >= kNoSpeech) return "no-speech";
    if (command.load() == Command::kStop || listened >= kLongestSession ||
        (heard && listened - voiced >= kEndAfterSpeech))
      break;
  }
  input.reset(); // closes the microphone before the last words are recognized
  if (heard) Emit("\"speechend\"");
  if (auto phrase = phrases.Finish()) decoder.Add({std::move(*phrase), spoken});
  decoder.Finish();
  while (!decoder.Done()) {
    if (command.load() == Command::kAbort) return "aborted";
    if (decoder.Failed()) return "service";
    std::this_thread::sleep_for(milliseconds(10));
  }
  if (transcript.Text().empty()) return "no-speech";
  if (transcript.Text().size() > kLongestText) return "service";
  EmitResult(transcript.Text(), true);
  return nullptr;
}

int main(int argc, char** argv) {
  std::map<std::string, std::string> options;
  const std::vector<std::string> arguments = ProgramArguments(argc, argv);
  for (size_t i = 0; i + 1 < arguments.size(); i += 2) options[arguments[i]] = arguments[i + 1];
  const auto log = [](ggml_log_level level, const char* text, void*) {
    // Which CPU backend was picked explains a slow PC.
    const bool backend = std::strstr(text, "loaded CPU backend") != nullptr;
    if (backend || level == GGML_LOG_LEVEL_WARN || level == GGML_LOG_LEVEL_ERROR) std::fputs(text, stderr);
  };
  whisper_log_set(log, nullptr);
  RaisePriority();
  std::thread(ReadCommands).detach();
  if (const char* error = Dictate(options)) Emit("\"error\",\"code\":\"" + std::string(error) + "\"");
  std::fprintf(stderr, "timing peak_mb=%zu\n", PeakMemoryMb());
  Emit("\"end\"");
  std::_Exit(0); // the command thread is still reading stdin
}
