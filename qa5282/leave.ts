// Temporary, never merged (#5282): the command the host shows to leave a mesh, typed into a real PowerShell as a person does.
import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [built = "", temp = ""] = process.argv.slice(2);
const HC = process.env["HC"] ?? "";
// What a person's folder can hold: a space, an apostrophe, a dollar sign.
const BASE = join(temp, "it's a $HOME folder");
const say = (name: string, value: unknown): void => console.log("RESULT", name, JSON.stringify(value));
const failed: string[] = [];
const program = join(BASE, "Doriterm app", "doriface-host.exe");
mkdirSync(join(BASE, "Doriterm app"), { recursive: true });
copyFileSync(built, program);

interface Said {
  readonly code: number | null;
  readonly text: string;
}
const run = (command: string, args: readonly string[], input = "", ms = 90_000, env = process.env): Promise<Said> =>
  new Promise((resolve) => {
    const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let text = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (bytes: Buffer) => (text += bytes.toString()));
    const over = setTimeout(() => child.kill(), ms);
    child.once("close", (code) => {
      clearTimeout(over);
      resolve({ code, text });
    });
    child.stdin.end(input);
  });
const until = async (what: string, ms: number, holds: () => boolean): Promise<void> => {
  if (holds()) return;
  if (ms <= 0) throw new Error(`no ${what}`);
  await Bun.sleep(500);
  await until(what, ms - 500, holds);
};

interface Host {
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly stop: () => void;
  readonly call: (args: readonly string[], input?: string) => Promise<Said>;
}
/** `named`: the state folder is given on the command line; else the environment names it, as the default one. */
async function host(name: string, named: boolean): Promise<Host> {
  const state = join(BASE, `state of ${name}`);
  const env = {
    ...process.env,
    DORIFACE_RELAY_TRAFFIC: "test",
    DORITERM_DISABLE_TELEMETRY: "1",
    ...(named ? {} : { DORIFACE_HOST_STATE_DIR: state }),
  };
  const where = named ? ["--state-dir", state] : [];
  const log = join(temp, `${name}.log`);
  const child = spawn(
    program,
    [
      "--listen",
      "127.0.0.1:0",
      "--hc",
      HC,
      "--session",
      `qa-${name}`,
      "--relay-traffic",
      "test",
      "--no-resume",
      ...where,
    ],
    { env, stdio: ["ignore", "ignore", "pipe"] },
  );
  child.stderr.pipe(createWriteStream(log));
  const read = (): string => (existsSync(log) ? readFileSync(log, "utf8") : "");
  let ended: number | null | undefined;
  child.once("exit", (code) => (ended = code));
  await until(`${name} on the relay`, 60_000, () => ended !== undefined || read().includes("relay: connected")).catch(
    () => undefined,
  );
  if (!read().includes("relay: connected"))
    throw new Error(`${name} is not on the relay, exit ${String(ended)}: ${read().slice(-900)}`);
  return {
    state,
    env,
    stop: () => void child.kill(),
    call: (args, input) => run(program, [...args, ...where], input, 90_000, env),
  };
}
const meshOf = async (each: Host): Promise<string> =>
  (await each.call(["mesh", "status"])).text.trim().split("\n")[0] ?? "";
const linkOf = (text: string): string =>
  text.split(/\r?\n/).find((line) => /mesh/i.test(line) && /#\S{20,}/.test(line) && !line.includes(" ")) ??
  text.split(/\r?\n/).find((line) => /#\S{20,}/.test(line) && !line.trim().includes(" ")) ??
  "";
/** Types the command into the shell as a person would, one line, and answers what came back. */
const typed = async (shell: string, command: string, env: NodeJS.ProcessEnv): Promise<Said> =>
  run(
    shell,
    ["-NoProfile", "-NoLogo", "-Command", "-"],
    `${command}\n\nWrite-Output "EXIT $LASTEXITCODE"\n`,
    90_000,
    env,
  );

async function leaves(round: string, shell: string, named: boolean): Promise<void> {
  const tag = round.slice(0, 1);
  const hosts: Host[] = [];
  try {
    const [first, second] = [await host(`one-${tag}`, true), await host(`two-${tag}`, named)];
    hosts.push(first, second);
    const version = (await run(shell, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"])).text.trim();
    const joins = async (joiner: Host, inviter: Host, name: string): Promise<Said> => {
      const link = linkOf((await inviter.call(["mesh", "pair", "--auto", "--no-qr"])).text);
      if (link === "") throw new Error("no invite");
      const file = join(temp, `link-${tag}`);
      writeFileSync(file, link);
      return joiner.call(["mesh", "join", "--yes", "--name", name, "--from-file", file]);
    };
    const shownIn = (said: Said): string => /(& '.+)$/m.exec(said.text)?.[1]?.trim() ?? "";
    const left = (said: Said): boolean => /left the mesh/.test(said.text) && /EXIT 0/.test(said.text);
    // The words for a computer that is in this mesh already.
    const joined = await joins(second, first, `two-${tag}`);
    const again = await joins(second, first, `two-${tag}`);
    const command = shownIn(again);
    if (command === "") throw new Error(`no command shown: ${again.text.replaceAll(/#\S+/g, "#...").slice(0, 400)}`);
    const leaving = await typed(shell, command, second.env);
    const after = await meshOf(second);
    // The first computer is alone in its mesh now: the words for a computer with a mesh of its own.
    const refused = await joins(first, second, `one-${tag}`);
    const command2 = shownIn(refused);
    const leaving2 = command2 === "" ? { code: null, text: "no command" } : await typed(shell, command2, first.env);
    const rejoined = await joins(first, second, `one-${tag}`);
    const ok =
      /joined mesh/.test(joined.text) &&
      /already in mesh/.test(again.text) &&
      left(leaving) &&
      refused.text.includes("in PowerShell") &&
      left(leaving2) &&
      /joined mesh/.test(rejoined.text);
    if (!ok) failed.push(round);
    say(round, {
      ok,
      version,
      command,
      leaving: leaving.text.trim(),
      after,
      refused: refused.text.trim().slice(0, 260),
      command2,
      leaving2: leaving2.text.trim(),
      rejoined: rejoined.text.trim().slice(0, 200),
    });
  } catch (error) {
    failed.push(round);
    say(round, { ok: false, why: String(error).slice(0, 700) });
  } finally {
    for (const each of hosts) each.stop();
    await Bun.sleep(1_500);
  }
}

const ROUNDS = [
  ["1 Windows PowerShell, state folder in the command", "powershell.exe", true],
  ["2 Windows PowerShell, default state folder", "powershell.exe", false],
  ["3 PowerShell 7, state folder in the command", "pwsh.exe", true],
] as const;
// One after the other: they share the computer's herdr-core and the relay.
await ROUNDS.reduce(
  (before, [round, shell, named]) => before.then(() => leaves(round, shell, named)),
  Promise.resolve(),
);
say("failed", failed);
process.exit(failed.length === 0 ? 0 : 1);
