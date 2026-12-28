import { afterAll, beforeAll, test } from "bun:test";
import { HcConnection } from "@doriface/client";
import { ProcessLink } from "@doriface/client/process-link";
import { createHcSession, type HcSession } from "../../../host/src/testing/hc-session.ts";
import { UnprovenLinks } from "../connection/wake.ts";
import { HeldInput, type InputSink, streamSink } from "./held-input.ts";
import { InputMarks } from "./input-marks.ts";
import { answering, sessionLink } from "./session-link.test-support.ts";

// A paste refused in the middle, against a real shell in paste mode: what is typed next must not land in the paste.
let session: HcSession;
beforeAll(() => {
  session = createHcSession("cut-paste");
});
afterAll(() => session.dispose());

test("after a refused paste, Ctrl+C and the next line reach the shell as typed", async () => {
  const child = Bun.spawn([session.hc, "connect", "--session", session.name], {
    env: session.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const connection = await HcConnection.open(new ProcessLink(child));
  const { address } = await connection.call("terminal.run", {
    argv: ["bash", "--noprofile", "--norc", "-i"],
    env: { PS1: "ready$ ", INPUTRC: "/dev/null" },
    cwd: "/tmp",
  });
  const attach = async () => {
    const stream = await connection.attach({ terminal: address, cols: 80, rows: 24 });
    let seen = "";
    let waiting: { readonly text: string; readonly found: () => void } | undefined;
    stream.onData((bytes) => {
      seen += new TextDecoder().decode(bytes);
      if (waiting !== undefined && seen.includes(waiting.text)) waiting.found();
    });
    const until = (text: string): Promise<void> =>
      new Promise((found) => {
        if (seen.includes(text)) found();
        else waiting = { text, found };
      });
    return { stream, until };
  };

  const first = await attach();
  await first.until("ready$");
  first.stream.write("bind 'set enable-bracketed-paste on'; echo mode-$((1+1))\r");
  await first.until("mode-2");
  const marks = new InputMarks(first.stream.channel);
  const typed = {
    core: "00d1f2a3b4c5d6e7",
    at: 0,
    paste: true,
    behindPaste: false,
    behindUpload: false,
    lineBegun: false,
    nth: 1,
  };
  const [arrived] = marks.pieces(new TextEncoder().encode(`\u001b[200~begun ${"x ".repeat(12_000)}\u001b[201~`), typed);
  first.stream.write(arrived?.bytes ?? "");
  const refused = marks.refused(1);
  await first.stream.close();
  let sink: InputSink | null = null;
  const link = sessionLink(answering);
  const held = new HeldInput(
    new UnprovenLinks(),
    () => link,
    () => sink,
  );
  held.refused(refused ?? null, "not sent");

  const second = await attach();
  sink = streamSink(second.stream);
  held.drainTo(sink);
  // The paste ends, and what arrived of it stands at the prompt to be looked at. Without this the shell shows nothing
  // and takes all that is typed, Enter and all, for more of the paste.
  await second.until("begun");
  held.interruptAndTypeOn();
  // Each step once the last is done: the shell drops what arrives together with a Ctrl+C.
  await second.until("^C\u001b[?2004l");
  await second.until("\u001b[?2004hready$ ");
  held.send("echo typed-$((40+2))\r");
  await second.until("typed-42");
  connection.close();
  await child.exited;
});
