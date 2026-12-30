/* oxlint-disable no-await-in-loop -- one after the other: archives over 100 MB, and runs that share a port */
/**
 * `bun scripts/soniox-real.ts [--real --key-file FILE] [playwright args]`: recorded Korean and English through a Soniox
 * dictation, ended by each of its keys (e2e/soniox-real.e2e.ts, #5291). By itself it dials nobody: the test plays the
 * service. `--real` sends about two minutes of audio to Soniox, at the cost of the account whose key is in FILE.
 * The recordings are fetched once (300 MB) into .soniox-speech, or named with SONIOX_SPEECH.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SPEECH } from "../e2e/soniox-speech.ts";

const SOURCE = "https://huggingface.co/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data";
const RATE = 16_000;
const WEB = join(import.meta.dir, "..");

/** The samples of a mono 32-bit float WAV file, as the set holds them, in 16 bits. */
function samples(wav: Buffer): Int16Array {
  let at = 12;
  while (wav.toString("latin1", at, at + 4) !== "data") at += 8 + wav.readUInt32LE(at + 4);
  const count = wav.readUInt32LE(at + 4) / 4;
  return Int16Array.from({ length: count }, (_, index) =>
    Math.round(Math.max(-1, Math.min(1, wav.readFloatLE(at + 8 + index * 4))) * 32_767),
  );
}

function wavOf(parts: readonly Int16Array[]): Buffer {
  const audio = Buffer.concat(parts.map((part) => Buffer.from(part.buffer, part.byteOffset, part.byteLength)));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + audio.byteLength, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(audio.byteLength, 40);
  return Buffer.concat([head, audio]);
}

const args = process.argv.slice(2);
const real = args.includes("--real");
const keyAt = args.indexOf("--key-file");
const keyFile = keyAt === -1 ? undefined : args[keyAt + 1];
if (real !== (keyFile !== undefined)) throw new Error("--real and --key-file FILE go together");
if (keyFile !== undefined && (statSync(keyFile).mode & 0o077) !== 0)
  throw new Error("the key file must be readable by you alone (chmod 600)");
const rest = args.filter(
  (arg, index) => arg !== "--real" && (keyAt === -1 || (index !== keyAt && index !== keyAt + 1)),
);

const store = process.env["SONIOX_SPEECH"] ?? join(WEB, ".soniox-speech");
const made = mkdtempSync(join(tmpdir(), "soniox-real-"));
try {
  for (const [language, { set, sentences }] of Object.entries(SPEECH)) {
    const files = sentences.map(({ file }) => join(store, "dev", file));
    if (!files.every((file) => existsSync(file))) {
      mkdirSync(store, { recursive: true });
      const names = sentences.map(({ file }) => `dev/${file}`);
      await Bun.$`curl --retry 3 -fsSL ${SOURCE}/${set}/audio/dev.tar.gz | tar -xzf - -C ${store} ${names}`;
    }
    const spoken = sentences.map(({ sha256 }, index) => {
      const wav = readFileSync(files[index] ?? "");
      if (createHash("sha256").update(wav).digest("hex") !== sha256) throw new Error(`${files[index]} is another file`);
      return samples(wav);
    });
    const silence = (seconds: number): Int16Array => new Int16Array(RATE * seconds);
    // Four seconds between the sentences: long past the pause that used to end a take.
    const parts = [
      silence(1),
      ...spoken.flatMap((part, index) => (index === 0 ? [part] : [silence(4), part])),
      silence(20),
    ];
    writeFileSync(join(made, `${language}.wav`), wavOf(parts));
  }
  console.log(real ? "Soniox itself: this spends money" : "the service is played here: nothing is dialed");
  const key = keyFile === undefined ? {} : { SONIOX_KEY_FILE: resolve(keyFile) };
  let code = 0;
  for (const language of Object.keys(SPEECH)) {
    const child = Bun.spawn(["bun", "scripts/e2e.ts", "soniox-real.e2e", "--workers=1", "--retries=0", ...rest], {
      cwd: WEB,
      env: { ...process.env, SONIOX_AUDIO: made, SONIOX_LANGUAGE: language, ...key },
      stdio: ["inherit", "inherit", "inherit"],
    });
    code = Math.max(code, await child.exited);
  }
  process.exitCode = code;
} finally {
  rmSync(made, { recursive: true, force: true });
}
