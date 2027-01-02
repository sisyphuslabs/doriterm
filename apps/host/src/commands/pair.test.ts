import {
  base64urlEncode,
  buildPairingUrl,
  DEFAULT_RELAY_URL,
  fingerprintOf,
  formatPairingCode,
} from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderUnicodeCompact } from "uqr";
import { listenControl } from "../control.ts";
import { CANNOT_TELL } from "../state/first-device.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { INVITES, PairingStore, pendingToWire } from "../state/pairing.ts";
import { meshJoinCommand } from "./mesh-join.ts";
import { pairCommand } from "./pair.ts";

function linkOf(text: string, prefix: string): string {
  const line = text.split("\n").find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) throw new Error(`no ${prefix} link in:\n${text}`);
  return line;
}

const fragmentOf = (link: string): URLSearchParams => new URLSearchParams(new URL(link).hash.slice(1));

const withStateDir = async (name: string, run: (dir: string) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), name));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Runs `run` as in a terminal. */
async function inTerminal<T>(run: () => Promise<T>): Promise<T> {
  const terminal = process.stdin.isTTY;
  process.stdin.isTTY = true;
  try {
    return await run();
  } finally {
    process.stdin.isTTY = terminal;
  }
}

/** Answers `pair` as a running host does, and ends the command's wait for a device at once. */
const serveOffer = (dir: string, offer = new PairingStore(dir).offer(Date.now())) => ({
  offer,
  control: listenControl(dir, ({ op }) =>
    op === "pair" ? Promise.resolve({ ...pendingToWire(offer), asks: true }) : Promise.reject(new Error("seen")),
  ),
});

/** What `pair` shows in a terminal beside a running host. */
async function shown(dir: string, ...args: readonly string[]) {
  const { offer, control } = serveOffer(dir);
  let text = "";
  try {
    const run = inTerminal(() => pairCommand([...args, "--state-dir", dir], (chunk) => void (text += chunk)));
    await expect(run).rejects.toThrow("seen");
  } finally {
    control.stop();
  }
  return { offer, text };
}

describe("doriface-host pair", () => {
  test("prints the desktop app's deep link by default, never the web app's origin", async () => {
    await withStateDir("dh-pair-", async (dir) => {
      const { offer, text } = await shown(dir, "--no-qr");
      const identity = loadHostIdentity(dir);
      expect(text).toContain(`fingerprint ${fingerprintOf(identity.noise.publicKey)}`);
      expect(text).not.toContain("https://app.doriterm.com");
      expect(text.split("\n").filter((line) => line.startsWith("http"))).toEqual([]);
      expect(text).toContain("Doriterm desktop app");
      const link = fragmentOf(linkOf(text, "doriface://pair#"));
      expect([...link.keys()]).toEqual(["h", "k", "s", "p", "r"]);
      expect([link.get("h"), link.get("p")]).toEqual([identity.hostId, base64urlEncode(offer.linkSecret)]);
      expect(text).toContain(formatPairingCode(offer.code));
    });
  });

  test("the QR code is the hosted web app's /pair page for a phone, while the printed link stays the deep link", async () => {
    await withStateDir("dh-pair-qr-", async (dir) => {
      const { offer, text } = await shown(dir);
      const identity = loadHostIdentity(dir);
      const phone = buildPairingUrl({
        webOrigin: "https://app.doriterm.com",
        hostId: identity.hostId,
        noiseStaticPub: identity.noise.publicKey,
        signPub: identity.sign.publicKey,
        linkSecret: offer.linkSecret,
        relayUrl: DEFAULT_RELAY_URL,
      });
      expect(text).toContain(renderUnicodeCompact(phone, { ecc: "L", border: 2 }));
      expect(new URL(linkOf(text, "doriface://pair#")).hash).toBe(new URL(phone).hash);
    });
  });

  test("--web-origin still prints that origin's pairing page, and says it opens in a browser", async () => {
    await withStateDir("dh-pair-web-", async (dir) => {
      const { text } = await shown(dir, "--no-qr", "--web-origin", "https://web.example");
      expect([...fragmentOf(linkOf(text, "https://web.example/pair#")).keys()]).toEqual(["h", "k", "s", "p", "r"]);
      expect(text).not.toContain("doriface://pair#");
      expect(text).not.toContain("https://app.doriterm.com");
      expect(text).toContain("browser");
    });
  });

  test("--auto prints where its link is, and neither the link nor the code", async () => {
    await withStateDir("dh-pair-auto-", async (dir) => {
      let said = "";
      await pairCommand(["--auto", "--state-dir", dir], (text) => void (said += text));
      const { code, linkSecret } = new PairingStore(dir).read() ?? {};
      const [file = "", ...others] = readdirSync(join(dir, INVITES)).map((name) => join(dir, INVITES, name));
      expect(others).toEqual([]);
      expect(said).toStartWith(`link        in ${file}, for one use\n`);
      expect(said).toContain(`fingerprint ${fingerprintOf(loadHostIdentity(dir).noise.publicKey)}`);
      expect([said.includes("pair#"), said.includes(formatPairingCode(code ?? ""))]).toEqual([false, false]);
      const link = fragmentOf(readFileSync(file, "utf8").trim());
      expect(link.get("p")).toBe(base64urlEncode(linkSecret ?? new Uint8Array()));
    });
  });
});

test("a running host too old to ask, or to make the invite's file, gets no link shown", async () => {
  await withStateDir("dh-pair-older-", async (dir) => {
    const offer = new PairingStore(dir).offer(Date.now());
    const control = listenControl(dir, () => Promise.resolve(pendingToWire(offer)));
    let text = "";
    const out = (chunk: string) => void (text += chunk);
    const old = "the running host is older than this command";
    try {
      await inTerminal(() => expect(pairCommand(["--no-qr", "--state-dir", dir], out)).rejects.toThrow(old));
      await expect(pairCommand(["--auto", "--state-dir", dir], out)).rejects.toThrow(old);
      const mesh = meshJoinCommand(["pair", "--auto", "--state-dir", dir], out, () => {});
      await expect(mesh).rejects.toThrow(old);
    } finally {
      control.stop();
    }
    expect(text).not.toContain("pair#");
  });
});

test("without a running host, pair opens no offer and says that the host asks there", async () => {
  await withStateDir("dh-pair-no-host-", async (dir) => {
    let text = "";
    const run = inTerminal(() => pairCommand(["--no-qr", "--state-dir", dir], (chunk) => void (text += chunk)));
    await expect(run).rejects.toThrow(
      "doriface-host is not running on this state dir (it has no host.sock): it asks here",
    );
    expect([new PairingStore(dir).read(), text]).toEqual([undefined, ""]);
  });
});

test("--auto is refused while the record of this host's mesh cannot be read, as a machine may be connected", async () => {
  await withStateDir("dh-pair-unreadable-", async (dir) => {
    writeFileSync(join(dir, "mesh.json"), "{ not json", { mode: 0o600 });
    await expect(pairCommand(["--auto", "--state-dir", dir], () => {})).rejects.toThrow(CANNOT_TELL);
    expect(new PairingStore(dir).read()).toBeUndefined();
  });
});

describe("doriface-host pair --wait-host", () => {
  test("refuses, and opens no offer, when no running host answers in time", async () => {
    await withStateDir("dh-pair-wait-none-", async (dir) => {
      await expect(pairCommand(["--auto", "--state-dir", dir, "--wait-host", "0.5"], () => {})).rejects.toThrow(
        /no running doriface-host answered/,
      );
      expect(new PairingStore(dir).read()).toBeUndefined();
    });
  });

  test("waits for a host that starts after it, then prints that host's offer", async () => {
    await withStateDir("dh-pair-wait-late-", async (dir) => {
      let served: ReturnType<typeof serveOffer> | undefined;
      let text = "";
      try {
        const args = ["--no-qr", "--state-dir", dir, "--wait-host", "10"];
        const run = inTerminal(() =>
          pairCommand(args, (chunk) => {
            text += chunk;
            // The host starts, and has an offer, only once pair says it is waiting.
            if (served === undefined && text.includes("Waiting for doriface-host")) {
              served = serveOffer(dir);
              new PairingStore(dir).setSlot(served.offer.code, "registered");
            }
          }),
        );
        await expect(run).rejects.toThrow("seen");
      } finally {
        served?.control.stop();
      }
      const secret = served?.offer.linkSecret ?? new Uint8Array();
      expect(fragmentOf(linkOf(text, "doriface://pair#")).get("p")).toBe(base64urlEncode(secret));
    });
  });

  test("waits for the relay to register the code, so the printed code works on its first try", async () => {
    await withStateDir("dh-pair-wait-slot-", async (dir) => {
      const { offer, control } = serveOffer(dir);
      let text = "";
      let registered = false;
      try {
        const args = ["--no-qr", "--state-dir", dir, "--wait-host", "10"];
        const run = inTerminal(() =>
          pairCommand(args, (chunk) => {
            text += chunk;
            if (!registered && text.includes("Waiting for the relay")) {
              registered = true;
              new PairingStore(dir).setSlot(offer.code, "registered");
            }
          }),
        );
        await expect(run).rejects.toThrow("seen");
      } finally {
        control.stop();
      }
      expect(registered).toBe(true);
      const codeLine = text.split("\n").find((line) => line.startsWith("code "));
      expect(codeLine).toBe(`code        ${formatPairingCode(offer.code)}`);
    });
  });

  test("rejects a wait that is not a positive number of seconds", async () => {
    await withStateDir("dh-pair-wait-bad-", async (dir) => {
      await expect(pairCommand(["--auto", "--state-dir", dir, "--wait-host", "soon"], () => {})).rejects.toThrow(
        /--wait-host wants a positive number of seconds/,
      );
    });
  });
});
