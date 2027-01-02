import { messageOf } from "@doriface/protocol";
import { reportEvent } from "./windows-event.ts";
import { type JoinMark, JOIN_TAG, markIn, markLine } from "./join-mark.ts";

/** The entries the system still holds, or why they cannot be read here. */
export type MarksRead = { readonly marks: readonly JoinMark[] } | { readonly unavailable: string };

/**
 * The operating system's own log: this user can add an entry there, and only an administrator can take one away. How long an
 * entry stays is the system's own rule, and so is who may read it.
 */
export interface SystemLog {
  write(hostId: string, mark: JoinMark): Promise<void>;
  /** This host's entries since `since`. */
  read(hostId: string, since: Date): Promise<MarksRead>;
}

/** Reading a week of the macOS log takes this long at most. */
const READ_MS = 60_000;

async function run(argv: readonly string[], input = ""): Promise<string> {
  const child = Bun.spawn([...argv], {
    stdin: Buffer.from(input),
    stdout: "pipe",
    stderr: "pipe",
    timeout: READ_MS,
    env: { ...process.env, LC_ALL: "C" },
  });
  const [out, said] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(said.trim().slice(-200) || `${argv[0]} ended with ${child.exitCode}`);
  return out;
}

const jsonLines = (text: string): readonly unknown[] =>
  text.split("\n").flatMap((line) => {
    try {
      return line.startsWith("{") ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
const two = (value: number): string => String(value).padStart(2, "0");
/** As `log show --start` takes a time: this computer's own clock. */
const localTime = (at: Date): string =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
const unescaped = (xml: string): string =>
  xml
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

interface Platform {
  readonly write: (line: string, tag: string) => Promise<unknown>;
  /** The text of each entry under `tag` since `since`. */
  readonly read: (tag: string, since: Date) => Promise<readonly string[]>;
}

const PLATFORMS: Partial<Record<NodeJS.Platform, Platform>> = {
  // journald keeps an ordinary user's entries in a file that belongs to root, and notes itself who wrote each (`_UID`).
  linux: {
    write: (line, tag) => run(["logger", "--journald"], `MESSAGE=${line}\nSYSLOG_IDENTIFIER=${tag}\nPRIORITY=5\n`),
    read: async (tag, since) => {
      const from = `@${Math.floor(since.getTime() / 1000)}`;
      const by = `_UID=${process.getuid?.() ?? 0}`;
      const args = ["-q", "-o", "json", "--no-pager", "--since", from, `SYSLOG_IDENTIFIER=${tag}`, by];
      return jsonLines(await run(["journalctl", ...args])).map((entry) =>
        String(Reflect.get(Object(entry), "MESSAGE")),
      );
    },
  },
  // `logger` writes its text as a public one: the unified log hides only what a program marks as private.
  darwin: {
    // The tag stands in the text as well, as the unified log keeps no other place for it.
    write: (line, tag) => run(["/usr/bin/logger", "-t", tag, "-p", "user.notice", `${tag}: ${line}`]),
    read: async (tag, since) => {
      const which = `process == "logger" AND eventMessage CONTAINS "${tag}: "`;
      const args = ["show", "--style", "ndjson", "--start", localTime(since), "--predicate", which];
      const shown = await run(["/usr/bin/log", ...args]);
      return jsonLines(shown).map((entry) => String(Reflect.get(Object(entry), "eventMessage")));
    },
  },
  // The Application log takes an event of a source nobody registered, which needs an administrator; it is then shown with a
  // note that the source has no description, and its text beside that.
  win32: {
    write: async (line, tag) => reportEvent(tag, line),
    read: async (tag, since) => {
      const which = `*[System[Provider[@Name='${tag}'] and TimeCreated[@SystemTime>='${since.toISOString()}']]]`;
      const xml = await run(["wevtutil", "qe", "Application", `/q:${which}`, "/f:xml"]);
      return [...xml.matchAll(/<Data>([^<]*)<\/Data>/g)].map(([, text = ""]) => unescaped(text));
    },
  },
};

/** This platform's log; undefined where the host knows none, and where `DORIFACE_SYSTEM_LOG=off` asks for none. */
export function systemLogOf(
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  tag = JOIN_TAG,
): SystemLog | undefined {
  const system = PLATFORMS[platform];
  if (system === undefined || env["DORIFACE_SYSTEM_LOG"] === "off") return undefined;
  return {
    write: async (hostId, mark) => void (await system.write(markLine(hostId, mark), tag)),
    read: async (hostId, since) => {
      try {
        const texts = await system.read(tag, since);
        return { marks: texts.flatMap((text) => markIn(hostId, text) ?? []) };
      } catch (error) {
        return { unavailable: messageOf(error) };
      }
    },
  };
}
