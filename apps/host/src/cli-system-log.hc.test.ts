import { generateX25519, parsePairingUrl, rawStaticKey } from "@doriface/crypto";
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptOffer } from "./testing/app-offer.ts";
import { openE2eeClient } from "./testing/e2ee-client.ts";
import { createHcSession } from "./testing/hc-session.ts";

/**
 * The host program as it is started for people, and the system's own command to write its log: on Linux one found by PATH,
 * so a stand-in there hears what the program writes and this machine's log gets nothing.
 */
test.skipIf(process.platform !== "linux")("the host program writes who came in to the system's log", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-cli-log-"));
  const [bin, heard, stateDir] = [join(dir, "bin"), join(dir, "heard"), join(dir, "state")];
  mkdirSync(bin);
  writeFileSync(join(bin, "logger"), `#!/bin/sh\n{ echo "$*"; cat; } > ${heard}.part\nmv ${heard}.part ${heard}\n`);
  chmodSync(join(bin, "logger"), 0o755);
  const filed = Promise.withResolvers<void>();
  const watcher = watch(dir, (_event, name) => (name === "heard" ? filed.resolve() : undefined));
  const session = createHcSession("cli-system-log", { PATH: `${bin}:${process.env["PATH"] ?? ""}` });
  const { DORIFACE_SYSTEM_LOG: _off, ...env } = session.env;
  const args = ["--listen", "127.0.0.1:0", "--lan-listen", "127.0.0.1:0", "--no-relay", "--state-dir", stateDir];
  const program = Bun.spawn(
    [process.execPath, join(import.meta.dir, "cli.ts"), ...args, "--hc", session.hc, "--session", session.name],
    { env, stdin: "ignore", stdout: "ignore", stderr: "pipe" },
  );
  try {
    let said = "";
    let url: string | undefined;
    for await (const chunk of program.stderr) {
      said += Buffer.from(chunk).toString();
      url = /end-to-end encrypted at \S+ and (ws:\S+?);/.exec(said)?.[1];
      if (url !== undefined) break;
    }
    if (url === undefined) throw new Error(`the program did not start: ${said}`);
    const offer = parsePairingUrl((await scriptOffer(stateDir)).url);
    const { link, reader } = await openE2eeClient(url, {
      hostId: offer.hostId,
      staticKey: rawStaticKey(generateX25519()),
      remoteStatic: offer.noiseStaticPub,
      pairing: { mode: "link", linkSecret: offer.linkSecret, name: "Anna's phone" },
    });
    link.send(new TextEncoder().encode('{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n'));
    await reader.line();
    link.close();
    await filed.promise;
    const written = readFileSync(heard, "utf8");
    expect(written).toContain("--journald");
    expect(written).toMatch(
      new RegExp(`doriterm-join v1 host=${offer.hostId} at=\\S+ key=[0-9A-F]{40} name="Anna's phone"`),
    );
  } finally {
    watcher.close();
    program.kill();
    await program.exited;
    await session.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
