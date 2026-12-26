/** One file of the speech model: where it is downloaded from, and the size and SHA-256 it must have. */
export interface ModelFile {
  readonly name: string;
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** What speech-whisper needs: `model` recognizes the words, `vad` finds where someone speaks. */
export interface SpeechModelFiles {
  readonly model: ModelFile;
  readonly vad: ModelFile;
}

/**
 * The speech model Windows downloads once for Korean (#749), each file at a pinned revision. CI imports this module too,
 * so it imports nothing.
 */
export const SPEECH_MODEL_FILES: SpeechModelFiles = {
  model: {
    name: "ggml-small-q8_0.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q8_0.bin",
    bytes: 264_464_607,
    sha256: "49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f",
  },
  vad: {
    name: "ggml-silero-v5.1.2.bin",
    url: "https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/ggml-silero-v5.1.2.bin",
    bytes: 885_098,
    sha256: "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf",
  },
};
