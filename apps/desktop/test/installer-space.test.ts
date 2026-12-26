import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * #5077: electron-builder's installer removes the old version before it unpacks the new one, so a disk that is too full
 * left no app. build/installer.nsh refuses such an install first. No NSIS runs here, so this evaluates the shipped
 * macro's arithmetic and branches; an instruction it does not know throws. The real setup.exe needs Windows.
 */
const source = readFileSync(join(import.meta.dir, "..", "build", "installer.nsh"), "utf8");

function macro(name: string): string[] {
  const body = new RegExp(`^!macro ${name}\\b.*\\n([\\s\\S]*?)^!macroend`, "m").exec(source)?.[1];
  if (body === undefined) throw new Error(`installer.nsh has no macro ${name}`);
  return body
    .split("\n")
    .map((line) => line.replace(/\s#.*$/, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

interface Computer {
  /** MB of the new version unpacked and packed, and of the installed one; 0 when none is. */
  readonly unpacked: number;
  readonly packed: number;
  readonly old: number;
  /** MB free on the app's drive and, when the temporary folder is on another one, there. */
  readonly free: number;
  readonly freeTemp?: number;
  readonly silent?: boolean;
  readonly forceRun?: boolean;
  /** Whether the app has been used here, so that its settings folder is there. */
  readonly settings?: boolean;
}
interface Outcome {
  readonly exitCode?: number;
  readonly message?: string;
  readonly done: readonly string[];
}

function run(pc: Computer): Outcome {
  const lines = macro("doritermCheckSpace");
  const values: Record<string, string> = {
    $INSTDIR: "C:\\app",
    $TEMP: pc.freeTemp === undefined ? "C:\\t" : "D:\\t",
    $EXEPATH: "setup.exe",
  };
  const get = (text: string): string =>
    text.replace(/\$(?:\{\w+\}|[A-Z]+|\d)/g, (name) => values[name] ?? (/^\$\d$/.test(name) ? "" : name));
  const done: string[] = [];
  const conditions: Record<string, boolean> = {
    "${Silent}": pc.silent === true,
    "${isForceRun}": pc.forceRun === true,
    "${Errors}": false,
    '${FileExists} "$APPDATA\\doriface\\*.*"': pc.settings === true,
    '${FileExists} "$INSTDIR\\${UNINSTALL_FILENAME}"': pc.old > 0,
    '${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"': pc.old > 0,
  };
  const holds = (text: string): boolean => {
    if (text in conditions) return conditions[text] === true;
    const [, left = "", sign, right = ""] = /^(\S+) (==|>=|<) (\S+)$/.exec(text) ?? [];
    if (sign === "==") return get(left) === get(right);
    if (sign === ">=") return Number(get(left)) >= Number(get(right));
    if (sign === "<") return Number(get(left)) < Number(get(right));
    throw new Error(`unmodelled condition ${text}`);
  };
  let [message, exitCode]: [string | undefined, number | undefined] = [undefined, undefined];
  const ifs: boolean[] = [];
  for (const line of lines) {
    const [word = "", ...rest] = line.split(" ");
    const arg = rest.join(" ");
    if (word === "${If}" || word === "${IfNot}") ifs.push(ifs.every(Boolean) && holds(arg) === (word === "${If}"));
    else if (word === "${AndIf}") ifs.push((ifs.pop() ?? false) && ifs.every(Boolean) && holds(arg));
    else if (word === "${EndIf}") ifs.pop();
    else if (!ifs.every(Boolean)) continue;
    else if (word === "!insertmacro") {
      const [name, first = "", second = ""] = [rest[0], rest[1], rest[2]];
      if (name === "doritermUnpackedSize") values[first] = String(pc.unpacked);
      else if (name === "doritermVolume") values[second] = get(first).replaceAll('"', "").slice(0, 3);
      else if (name === "doritermFreeSpace") {
        const folder = get(first).replaceAll('"', "");
        // Windows names no free space for a folder that is not there, and the macro then answers "enough".
        const missing = folder === values["$INSTDIR"] && pc.old === 0;
        values[second] = missing ? "2147483647" : String(folder.startsWith("D:") ? pc.freeTemp : pc.free);
      } else throw new Error(`unmodelled macro ${line}`);
    } else if (word === "FileSeek") values[rest.at(-1) ?? ""] = String(pc.packed * 1048576 - 1);
    else if (word === "${GetSize}") values["$2"] = String(pc.old);
    else if (word === "StrCpy")
      values[rest[0] ?? ""] = get(rest[1] ?? "")
        .replaceAll('"', "")
        .slice(0, rest[2] === undefined ? undefined : Number(rest[2]));
    else if (word === "IntOp") {
      const [to = "", left = "", sign, right = ""] = rest;
      const [a, b] = [Number(get(left)), Number(get(right))];
      if (Number.isNaN(a) || Number.isNaN(b)) throw new Error(`no number in ${line}`);
      const answers: Record<string, number> = { "+": a + b, "-": a - b, "/": Math.trunc(a / b) };
      const answer = answers[sign ?? ""];
      if (answer === undefined) throw new Error(`unmodelled operation ${line}`);
      values[to] = String(answer);
    } else if (word === "FileWrite") done.push(`tell ${get(/'(.*)'/.exec(arg)?.[1] ?? "")}`);
    else if (word === "MessageBox") message = get(/"(.*)"$/.exec(arg)?.[1] ?? "");
    else if (word === "${StdUtils.ExecShellAsUser}") done.push("start the old app");
    else if (word === "RMDir") done.push(`remove ${arg} if empty`);
    else if (word === "SetErrorLevel") exitCode = Number(arg);
    else if (word === "Quit") return { ...(message === undefined ? {} : { message }), exitCode: exitCode ?? 0, done };
    else if (
      !["FileOpen", "FileClose", "SetOutPath", "ClearErrors", "${For}", "${Next}", "${ExitFor}", "Sleep"].includes(word)
    )
      throw new Error(`unmodelled NSIS instruction: ${line}`);
  }
  return { ...(message === undefined ? {} : { message }), done };
}

// The sizes of v0.1.145 for x64.
const APP = { unpacked: 539, packed: 185, old: 538 };
const REMOVE = "remove $INSTDIR if empty";

describe("the Windows setup's space check (#5077)", () => {
  test("it runs once the machine is accepted, before anything of the old version is touched", () => {
    expect(macro("customInit").at(-1)).toBe("!insertmacro doritermCheckSpace");
  });

  test("an update with 250, 500 or 700 MB free is refused with 112, and starts the old app again", () => {
    for (const free of [250, 500, 700])
      for (const silent of [true, false]) {
        const outcome = run({ ...APP, free, silent, forceRun: true });
        expect(outcome).toMatchObject({ exitCode: 112, done: ["start the old app", REMOVE] });
        expect(outcome.message === undefined).toBe(silent);
      }
  });

  test("the message says what is needed, what is free, and that nothing was changed", () => {
    const { message } = run({ ...APP, free: 500 });
    expect(message).toMatch(
      /needs 7\d\d MB of free space on C:\\ to install, and 500 MB are free\. Nothing was changed\./,
    );
  });

  test("an update with 800 MB free goes on, and so does a first install once the app fits as well", () => {
    expect(run({ ...APP, free: 800 })).toEqual({ done: [] });
    expect(run({ ...APP, old: 0, free: 800, silent: true })).toEqual({ exitCode: 112, done: [REMOVE] });
    expect(run({ ...APP, old: 0, free: 1400 })).toEqual({ done: [] });
  });

  test("a first install, whose folder is not there yet, is refused as well and leaves nothing", () => {
    for (const free of [500, 1300]) {
      expect(run({ ...APP, old: 0, free, silent: true })).toEqual({ exitCode: 112, done: [REMOVE] });
      expect(run({ ...APP, old: 0, free }).message).toMatch(new RegExp(`needs 13\\d\\d MB .* and ${free} MB are free`));
    }
    expect(run({ ...APP, old: 0, free: 500, freeTemp: 5000, silent: true }).exitCode).toBe(112);
    expect(run({ ...APP, old: 0, free: 700, freeTemp: 800, silent: true })).toEqual({ done: [] });
  });

  test("an app that installs when it quits is not started again", () => {
    expect(run({ ...APP, free: 500, silent: true }).done).toEqual([REMOVE]);
  });

  test("a silent refusal is written down for the app, only where it has been used before (#5070)", () => {
    const written = expect.stringMatching(/^tell \{"version":".*","needsMb":7\d\d,"freeMb":500,"drive":"C:"\}$/);
    const refused = { ...APP, free: 500, settings: true };
    expect(run({ ...refused, silent: true }).done).toEqual([written, REMOVE]);
    // The old app may start again by itself, so the file has to be there before it does.
    expect(run({ ...refused, silent: true, forceRun: true }).done).toEqual([written, "start the old app", REMOVE]);
    // After Restart to update the person has just read the installer's own window.
    const shown = run({ ...refused, forceRun: true });
    expect(shown.message).toContain("500 MB are free");
    expect(shown.done).toEqual(["start the old app", REMOVE]);
    expect(run({ ...APP, old: 0, free: 500, silent: true }).done).toEqual([REMOVE]);
    expect(run({ ...APP, free: 800, settings: true }).done).toEqual([]);
  });

  test("with the temporary folder on another drive, each drive needs only its own part", () => {
    expect(run({ ...APP, free: 100, freeTemp: 800 })).toEqual({ done: [] });
    expect(run({ ...APP, free: 40, freeTemp: 800 }).message).toContain("on C:\\");
    expect(run({ ...APP, free: 5000, freeTemp: 700 }).message).toContain("on D:\\");
  });
});
