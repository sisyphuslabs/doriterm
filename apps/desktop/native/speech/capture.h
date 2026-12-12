// What a macOS dictation session does when its input device changes under it (#869): AirPods connecting, a Bluetooth
// headset switching to its call profile, a mic unplugged. The engine stops on its own when that happens. Plain C with
// the audio calls passed in, so the decision is unit-tested with fakes off a Mac (test/speech-capture.test.ts).
#ifndef DF_CAPTURE_H
#define DF_CAPTURE_H

#include <stdbool.h>
#include <stddef.h>

/** Input changes before any speech that capture follows onto the new input; one more ends the session. */
#define DF_MAX_CAPTURE_RESTARTS 3u

typedef struct {
  bool ended;
  bool audioEnded;
  bool heard;
  unsigned restarts;
} DFCaptureState;

typedef struct {
  void *context;
  void (*stopAudio)(void *context);
  bool (*startCapture)(void *context);
  void (*endAudio)(void *context);
  void (*finish)(void *context, const char *error);
} DFCaptureOps;

/**
 * After speech, the audio ends and the words heard so far still arrive. Before any speech, capture starts again on the
 * new input as the same session, with its id and timers; the microphone went away only when the new input cannot be
 * started or keeps changing.
 */
static inline void DFInputChanged(DFCaptureState *state, const DFCaptureOps *ops) {
  if (state->ended || state->audioEnded) return;
  if (state->heard) {
    ops->endAudio(ops->context);
    return;
  }
  if (state->restarts >= DF_MAX_CAPTURE_RESTARTS) {
    ops->finish(ops->context, "audio-capture");
    return;
  }
  state->restarts += 1;
  ops->stopAudio(ops->context);
  if (!ops->startCapture(ops->context)) ops->finish(ops->context, "audio-capture");
}

#endif
