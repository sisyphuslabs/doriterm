import workletUrl from "./pcm-worklet.ts?worker&url";
import type { SonioxCapture } from "./soniox-recognizer.ts";

const emit = (target: EventTarget, type: string, fields: Record<string, unknown> = {}): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

/** Creates and resumes an AudioContext synchronously inside the user gesture that starts Soniox dictation. */
export function primeAudioContext(): AudioContext {
  const context = new AudioContext();
  void context.resume();
  return context;
}

/**
 * The microphone as raw 16 kHz PCM for Soniox, the same on every engine: iOS records only MP4 with MediaRecorder, which
 * Soniox's real-time API cannot read (#3067). Call it in the tap that starts the dictation: WebKit keeps an AudioContext
 * made or resumed outside a user gesture suspended, and a suspended context hears nothing.
 */
export function microphoneCapture(primed?: AudioContext): SonioxCapture {
  const context = primed ?? primeAudioContext();
  let stream: MediaStream | null = null;
  let closed = false;

  const release = (): void => {
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    void context.close().catch(() => undefined);
  };

  const capture = Object.assign(new EventTarget(), {
    async open(): Promise<void> {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      stream = media;
      if (closed) return release();
      await context.audioWorklet.addModule(workletUrl);
      if (closed) return release();
      const node = new AudioWorkletNode(context, "pcm-16k");
      node.port.addEventListener("message", (event) => emit(capture, "data", { data: event.data }));
      node.port.start();
      // WebKit runs a node only while the destination pulls it; the processor writes no output, so this plays silence.
      context.createMediaStreamSource(media).connect(node).connect(context.destination);
      // The mic taken away (another app, a call, the page sent to the background) ends the take like Done.
      for (const track of media.getAudioTracks()) track.addEventListener("ended", () => emit(capture, "ended"));
      if (context.state !== "running") await context.resume();
    },
    close(): void {
      if (closed) return;
      closed = true;
      release();
    },
  });
  return capture;
}
