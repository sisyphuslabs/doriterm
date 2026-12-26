#!/usr/bin/env bun
/**
 * Dictates Korean recordings to a built speech-whisper at the speed they were spoken, with the model the app downloads:
 * `bun scripts/whisper-recognition.ts <speech-whisper> <download dir> [--all] [--threads <n>]`. Without --threads the
 * program picks their number, as in the app. It uses 24 of the 96 sentences in
 * whisper-sentences.tsv (FLEURS test set, CC BY 4.0), or all of them with --all, which takes about 25 minutes. Prints one
 * line per recording, with the pauses it began to recognize in vain because the speaker went on, then the share of wrong characters (of all, and of the 62 sentences without Latin letters or
 * digits), how long after the speech its last words appear, the model's load time and the peak memory. Fails above 12%
 * wrong characters or on any event the app would not accept (#749).
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SPEECH_MODEL_FILES } from "../src/main/speech-model-files.ts";

interface Download {
  readonly url: string;
  readonly sha256: string;
}

const FLEURS =
  "https://huggingface.co/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/ko_kr";
const RECORDINGS: Download = {
  url: `${FLEURS}/audio/test.tar.gz`,
  sha256: "3489e529f2aad18d3357b746c5f955941d258b79dc60d8a102d5bced2a223184",
};
const SENTENCES = join(import.meta.dir, "whisper-sentences.tsv");
const COUNT = 24;
const MOST_WRONG = 0.12;

async function download({ url, sha256 }: Download, dir: string): Promise<string> {
  const path = join(dir, new URL(url).pathname.split("/").at(-1) ?? "file");
  const matches = async (): Promise<boolean> => {
    const hash = new Bun.CryptoHasher("sha256");
    for await (const part of Bun.file(path).stream()) hash.update(part);
    return hash.digest("hex") === sha256;
  };
  if (existsSync(path) && (await matches())) return path;
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  await Bun.write(path, response);
  if (!(await matches())) throw new Error(`${url}: not the pinned file`);
  return path;
}

/** The letters and digits only: spacing and punctuation are not what a wrong character means. */
const characters = (text: string): string[] => [
  ...text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, ""),
];

function distance(from: readonly string[], to: readonly string[]): number {
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
  from.forEach((letter, row) => {
    const current = [row + 1];
    to.forEach((other, column) => {
      const replaced = (previous[column] ?? 0) + (letter === other ? 0 : 1);
      current.push(Math.min(replaced, (previous[column + 1] ?? 0) + 1, (current[column] ?? 0) + 1));
    });
    previous = current;
  });
  return previous.at(-1) ?? 0;
}

interface Dictation {
  readonly text: string;
  readonly loadMs: number;
  readonly lastWordsMs: number;
  readonly phrases: string;
  readonly peakMb: number;
}

async function dictate(program: string, model: string, detector: string, recording: string): Promise<Dictation> {
  const child = Bun.spawn(
    [program, "--model", model, "--vad", detector, "--lang", "ko", "--wav", recording, ...threads],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  const [out, log, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const events = out
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as { kind: string; text?: string; final?: boolean; code?: string });
  const kinds = events.map((event) => event.kind);
  const last = events.at(-2);
  if (code !== 0 || kinds[0] !== "start" || kinds.at(-1) !== "end" || last?.kind !== "result" || !last.final)
    throw new Error(`${recording}: exit ${code}, events ${kinds.join(" ")} ${last?.code ?? ""}\n${log.slice(-2000)}`);
  const all = (name: string): number[] =>
    [...log.matchAll(new RegExp(`${name}=(\\d+)`, "g"))].map((match) => Number(match[1]));
  return {
    text: last.text ?? "",
    loadMs: all("load_ms")[0] ?? 0,
    lastWordsMs: all("text_after_speech_ms").at(-1) ?? 0,
    phrases: all("phrase_ms")
      .map((ms, index) => `${(ms / 1000).toFixed(1)}s in ${all("decode_ms")[index]}ms`)
      .concat(log.includes("dropped_ms=") ? [`${all("dropped_ms").length} dropped`] : [])
      .join(", "),
    peakMb: all("peak_mb")[0] ?? 0,
  };
}

const { positionals, values: options } = parseArgs({
  allowPositionals: true,
  options: { all: { type: "boolean" }, threads: { type: "string" } },
});
const [program, into] = positionals;
const threads = options.threads ? ["--threads", options.threads] : [];
if (!program || !into) {
  console.error("usage: bun scripts/whisper-recognition.ts <speech-whisper> <download dir> [--all] [--threads <n>]");
  process.exit(2);
}
const dir = resolve(into);
await mkdir(dir, { recursive: true });
const [model, detector, recordings] = await Promise.all(
  [SPEECH_MODEL_FILES.model, SPEECH_MODEL_FILES.vad, RECORDINGS].map((file) => download(file, dir)),
);
if (!model || !detector || !recordings) throw new Error("a download is missing");
// In its own directory and by name: a tar on Windows can read "D:" as a host name.
const unpack = Bun.spawn(["tar", "-xzf", "test.tar.gz"], { cwd: dir, stdout: "inherit", stderr: "inherit" });
if ((await unpack.exited) !== 0) throw new Error("tar failed");
/** Whisper writes a number in digits where the text spells it out, so sentences with none are counted on their own too. */
const isPlain = (text: string): boolean => !/[0-9a-z]/i.test(text);
const sentences = (await Bun.file(SENTENCES).text())
  .trim()
  .split("\n")
  .map((line) => {
    const [name = "", text = ""] = line.split("\t");
    return { name, text };
  });
const plain = sentences.filter(({ text }) => isPlain(text));
const every = Math.floor(plain.length / COUNT);
const chosen = options.all ? sentences : plain.filter((_, index) => index % every === 0).slice(0, COUNT);
console.log(`processor: ${cpus()[0]?.model.trim()}, ${cpus().length} logical cores`);
// One at a time, as a person dictates: the times count.
const results = await Array.fromAsync(chosen, async ({ name, text }) => {
  const result = await dictate(resolve(program), model, detector, join(dir, "test", name));
  const expected = characters(text);
  const wrong = distance(expected, characters(result.text));
  console.log(
    `${name}: ${wrong}/${expected.length} wrong, last words ${result.lastWordsMs} ms after speech; ${result.phrases}`,
  );
  return { ...result, wrong, total: expected.length, plain: isPlain(text) };
});
const spread = (values: number[]): string => {
  const sorted = values.toSorted((a, b) => a - b);
  return `median ${sorted[sorted.length >> 1]}, worst ${sorted.at(-1)}`;
};
const share = (of: typeof results): number =>
  of.reduce((sum, { wrong }) => sum + wrong, 0) / of.reduce((sum, { total }) => sum + total, 0);
const percent = (of: typeof results): string => `${(share(of) * 100).toFixed(2)}% of ${of.length} recordings`;
console.log(`wrong characters: ${percent(results)}`);
console.log(`wrong characters without Latin letters or digits: ${percent(results.filter((result) => result.plain))}`);
console.log(`last words after speech, ms: ${spread(results.map((result) => result.lastWordsMs))}`);
console.log(`model load, ms: ${spread(results.map((result) => result.loadMs))}`);
console.log(`peak memory, MB: ${spread(results.map((result) => result.peakMb))}`);
if (results.length !== chosen.length || share(results) > MOST_WRONG) process.exit(1);
