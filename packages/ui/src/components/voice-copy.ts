/**
 * Why a dictation ended without a transcript. `mic-system`, `speech-system`, `device-mac` and `dictation-mac` come
 * only from the macOS desktop app, whose recognizer is the system's own (#726); `mic-windows` and `device-windows` only from the Windows
 * app, which dictates through SAPI on the device (#749).
 */
export type VoiceError =
  | "permission"
  | "no-speech"
  | "microphone"
  | "network"
  | "language"
  | "service"
  | "soniox-key"
  | "device"
  | "mic-system"
  | "speech-system"
  | "device-mac"
  | "dictation-mac"
  | "mic-windows"
  | "device-windows";

interface ErrorCopy {
  readonly tone: "warning" | "error";
  readonly title: (language: string) => string;
  readonly body: (language: string) => string;
  /** Whether trying again can help without a change elsewhere first. */
  readonly retry: boolean;
}

/** Every failure says that nothing was typed, or what to change before trying again. */
export const VOICE_ERROR_COPY: Readonly<Record<VoiceError, ErrorCopy>> = {
  permission: {
    tone: "error",
    title: () => "Microphone access is off",
    body: () => "Allow the microphone for Doriterm in the browser's site settings, then try again.",
    retry: true,
  },
  "no-speech": {
    tone: "warning",
    title: () => "Didn't catch anything",
    body: () => "Nothing was typed. Try again a little closer to the microphone.",
    retry: true,
  },
  microphone: {
    tone: "error",
    title: () => "No microphone found",
    body: () => "Connect or turn on a microphone, then try again.",
    retry: true,
  },
  network: {
    tone: "warning",
    title: () => "The speech service didn't answer",
    body: () => "Nothing was typed. Check the connection, then try again.",
    retry: true,
  },
  language: {
    tone: "warning",
    title: (language) => `${language} isn't supported`,
    body: () => "The speech service can't recognize this language. Pick another in Settings > Voice input.",
    retry: false,
  },
  service: {
    tone: "error",
    title: () => "Speech recognition is turned off",
    body: () => "The browser or the system refused speech recognition. Nothing was typed.",
    retry: true,
  },
  "soniox-key": {
    tone: "warning",
    title: () => "No Soniox key on this device",
    body: () =>
      "This device can't open the Soniox key in the mesh vault. Add the key in Settings > Voice input, or pick another way to recognize speech there. Nothing was typed.",
    retry: false,
  },
  device: {
    tone: "warning",
    title: () => "Not available on this device",
    body: (language) =>
      `This browser can't recognize ${language} on the device itself. Allow its speech service in Settings > Voice input, or type instead.`,
    retry: false,
  },
  "mic-system": {
    tone: "error",
    title: () => "Microphone access is off",
    body: () =>
      "Turn on Doriterm in System Settings > Privacy & Security > Microphone, then try again. Nothing was typed.",
    retry: true,
  },
  "speech-system": {
    tone: "error",
    title: () => "Speech recognition is off",
    body: () =>
      "Turn on Doriterm in System Settings > Privacy & Security > Speech Recognition, then try again. Nothing was typed.",
    retry: true,
  },
  "device-mac": {
    tone: "warning",
    title: (language) => `macOS can't recognize ${language} here`,
    body: (language) =>
      `This Mac has no recognizer for ${language} on the device, and Apple's servers can't take it right now. Add ${language} in System Settings > Keyboard > Dictation so macOS downloads it, then try again. Or choose Soniox or another language in Settings > Voice input. Nothing was typed.`,
    retry: true,
  },
  "dictation-mac": {
    tone: "error",
    title: () => "Dictation is off in macOS",
    body: () =>
      "macOS recognizes speech only while Dictation is on. Turn it on in System Settings > Keyboard > Dictation, then try again. Nothing was typed.",
    retry: true,
  },
  "mic-windows": {
    tone: "error",
    title: () => "Microphone access is off",
    body: () =>
      "Turn on Microphone access and Let desktop apps access your microphone in Settings > Privacy & security > Microphone, then try again. Nothing was typed.",
    retry: true,
  },
  "device-windows": {
    tone: "warning",
    title: (language) => `${language} has no installed SAPI recognizer`,
    body: () =>
      "Windows needs an installed SAPI 5 desktop speech recognizer for this language. Pick an installed language in Settings > Voice input, or type instead. Audio never goes to an online speech service.",
    retry: true,
  },
};
