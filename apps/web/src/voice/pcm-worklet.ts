/**
 * The microphone as 16 kHz mono signed 16-bit PCM, in the audio thread. The context runs at the device's own rate (WebKit
 * fixes it at 44.1 or 48 kHz), so each output sample averages the input samples of its window, which also keeps what
 * lies above 8 kHz from folding back into speech. Every 100 ms of audio goes to the page as one transferred buffer.
 */

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

const RATE = 16_000;
const BATCH = RATE / 10;

class Pcm16k extends AudioWorkletProcessor {
  readonly #step = sampleRate / RATE;
  #next = this.#step;
  #at = 0;
  #sum = 0;
  #count = 0;
  #batch = new Int16Array(BATCH);
  #filled = 0;

  process(inputs: readonly (readonly Float32Array[])[]): boolean {
    const channels = inputs[0] ?? [];
    const frames = channels[0]?.length ?? 0;
    for (let frame = 0; frame < frames; frame += 1) {
      let value = 0;
      for (const channel of channels) value += channel[frame] ?? 0;
      this.#sum += value / channels.length;
      this.#count += 1;
      this.#at += 1;
      if (this.#at >= this.#next) {
        this.#next += this.#step;
        this.#push(this.#sum / this.#count);
        this.#sum = 0;
        this.#count = 0;
      }
    }
    return true;
  }

  #push(sample: number): void {
    const clamped = Math.max(-1, Math.min(1, sample));
    this.#batch[this.#filled] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    this.#filled += 1;
    if (this.#filled < BATCH) return;
    this.port.postMessage(this.#batch.buffer, [this.#batch.buffer]);
    this.#batch = new Int16Array(BATCH);
    this.#filled = 0;
  }
}

registerProcessor("pcm-16k", Pcm16k);
