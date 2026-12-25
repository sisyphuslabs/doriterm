import {
  base64urlEncode,
  buildPairingUrl,
  DEFAULT_RELAY_URL,
  fingerprintOf,
  formatPairingCode,
} from "@doriface/crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderUnicodeCompact } from "uqr";
import { listenControl } from "../control.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { PairingStore, pendingToWire } from "../state/pairing.ts";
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

/** Runs `pair --auto` and reads back what it wrote: its file holds the words a terminal would show. */
async function written(args: readonly string[], out: (text: string) => void = () => undefined): Promise<string> {
  const file = join(args[args.indexOf("--state-dir") + 1] ?? "", "link.txt");
  await pairCommand(["--auto", "--out", file, ...args], out);
  return readFileSync(file, "utf8");
}

describe("doriface-host pair", () => {
  const identityDir = mkdtempSync(join(tmpdir(), "dh-pair-"));
  let hostId: string;
  beforeAll(() => {
    hostId = loadHostIdentity(identityDir).hostId;
  });
  afterAll(() => rmSync(identityDir, { recursive: true, force: true }));

  test("prints the desktop app's deep link by default, never the web app's origin", async () => {
    const text = await written(["--no-qr", "--state-dir", identityDir]);
    expect(text).toContain(`fingerprint ${fingerprintOf(loadHostIdentity(identityDir).noise.publicKey)}`);
    expect(text).not.toContain("https://app.doriterm.com");
    expect(text.split("\n").filter((line) => line.startsWith("http"))).toEqual([]);
    expect(text).toContain("Doriterm desktop app");
    const link = linkOf(text, "doriface://pair#");
    expect(fragmentOf(link).get("h")).toBe(hostId);
    expect([...fragmentOf(link).keys()]).toEqual(["h", "k", "s", "p", "r"]);
    const offer = new PairingStore(identityDir).read();
    if (offer === undefined) throw new Error("pair printed a link but stored no offer");
    expect(fragmentOf(link).get("p")).toBe(base64urlEncode(offer.linkSecret));
    expect(text).toContain(formatPairingCode(offer.code));
  });

  test("the QR code is the hosted web app's /pair page for a phone, while the printed link stays the deep link", async () => {
    await withStateDir("dh-pair-qr-", async (dir) => {
      const text = await written(["--state-dir", dir]);
      const identity = loadHostIdentity(dir);
      const offer = new PairingStore(dir).read();
      if (offer === undefined) throw new Error("pair printed a QR code but stored no offer");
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
      const text = await written(["--no-qr", "--web-origin", "https://web.example", "--state-dir", dir]);
      const link = linkOf(text, "https://web.example/pair#");
      expect([...fragmentOf(link).keys()]).toEqual(["h", "k", "s", "p", "r"]);
      expect(text).not.toContain("doriface://pair#");
      expect(text).not.toContain("https://app.doriterm.com");
      expect(text).toContain("browser");
    });
  });
});

test("a running host too old to ask gets no link shown", async () => {
  const terminal = process.stdin.isTTY;
  process.stdin.isTTY = true;
  try {
    await withStateDir("dh-pair-older-", async (dir) => {
      const offer = new PairingStore(dir).offer(Date.now());
      const control = listenControl(dir, () => Promise.resolve(pendingToWire(offer)));
      let text = "";
      try {
        const run = pairCommand(["--no-qr", "--state-dir", dir], (chunk) => void (text += chunk));
        await expect(run).rejects.toThrow("the running host is older than this command");
      } finally {
        control.stop();
      }
      expect(text).not.toContain("pair#");
    });
  } finally {
    process.stdin.isTTY = terminal;
  }
});

describe("doriface-host mesh pair", () => {
  test("prints a deep link the joining machine can hand to mesh join, never the web app's origin", async () => {
    await withStateDir("dh-mesh-pair-", async (dir) => {
      const offer = new PairingStore(dir).offer(Date.now(), true);
      const control = listenControl(dir, () => Promise.resolve(pendingToWire(offer)));
      let text = "";
      try {
        await meshJoinCommand(
          ["pair", "--auto", "--out", join(dir, "link"), "--no-qr", "--state-dir", dir],
          () => {},
          () => {},
        );
        text = readFileSync(join(dir, "link"), "utf8");
      } finally {
        control.stop();
      }
      expect(text).not.toContain("https://app.doriterm.com");
      const link = linkOf(text, "doriface://pair#");
      const fragment = fragmentOf(link);
      expect([...fragment.keys()]).toEqual(["h", "k", "s", "p", "r", "m"]);
      expect(fragment.get("p")).toBe(base64urlEncode(offer.linkSecret));
      expect(fragment.get("m")).toBe("1");
    });
  });

  test("--web-origin still prints that origin's page, with the mesh flag", async () => {
    await withStateDir("dh-mesh-pair-web-", async (dir) => {
      const offer = new PairingStore(dir).offer(Date.now(), true);
      const control = listenControl(dir, () => Promise.resolve(pendingToWire(offer)));
      let text = "";
      try {
        await meshJoinCommand(
          ["pair", "--auto", "--out", join(dir, "link"), "--web-origin", "https://web.example", "--state-dir", dir],
          () => {},
          () => {},
        );
        text = readFileSync(join(dir, "link"), "utf8");
      } finally {
        control.stop();
      }
      const link = linkOf(text, "https://web.example/pair#");
      expect(fragmentOf(link).get("m")).toBe("1");
      expect(text).not.toContain("doriface://pair#");
      expect(text).not.toContain("https://app.doriterm.com");
    });
  });
});

describe("doriface-host pair --wait-host", () => {
  test("refuses, and opens no offer, when no running host answers in time", async () => {
    await withStateDir("dh-pair-wait-none-", async (dir) => {
      await expect(written(["--no-qr", "--state-dir", dir, "--wait-host", "0.5"])).rejects.toThrow(
        /no running doriface-host answered/,
      );
      expect(new PairingStore(dir).read()).toBeUndefined();
    });
  });

  test("waits for a host that starts after it, then prints that host's offer", async () => {
    await withStateDir("dh-pair-wait-late-", async (dir) => {
      let offer: ReturnType<PairingStore["offer"]> | undefined;
      let control: ReturnType<typeof listenControl> | undefined;
      let text = "";
      let file = "";
      try {
        file = await written(["--no-qr", "--state-dir", dir, "--wait-host", "10"], (chunk) => {
          text += chunk;
          // The host starts, and has an offer, only once pair says it is waiting.
          if (control === undefined && text.includes("Waiting for doriface-host")) {
            const made = (offer = new PairingStore(dir).offer(Date.now()));
            control = listenControl(dir, () => Promise.resolve(pendingToWire(made)));
          }
        });
      } finally {
        control?.stop();
      }
      expect(offer).toBeDefined();
      const link = linkOf(file, "doriface://pair#");
      expect(fragmentOf(link).get("p")).toBe(base64urlEncode(offer?.linkSecret ?? new Uint8Array()));
    });
  });

  test("waits for the relay to register the code, so the printed code works on its first try", async () => {
    await withStateDir("dh-pair-wait-slot-", async (dir) => {
      const offer = new PairingStore(dir).offer(Date.now());
      const control = listenControl(dir, () => Promise.resolve(pendingToWire(offer)));
      let text = "";
      let file = "";
      let registered = false;
      try {
        file = await written(["--no-qr", "--state-dir", dir, "--wait-host", "10"], (chunk) => {
          text += chunk;
          if (!registered && text.includes("Waiting for the relay")) {
            registered = true;
            new PairingStore(dir).setSlot(offer.code, "registered");
          }
        });
      } finally {
        control.stop();
      }
      expect(registered).toBe(true);
      const codeLine = file.split("\n").find((line) => line.startsWith("code "));
      expect(codeLine).toBe(`code        ${formatPairingCode(offer.code)}`);
    });
  });

  test("rejects a wait that is not a positive number of seconds", async () => {
    await withStateDir("dh-pair-wait-bad-", async (dir) => {
      await expect(written(["--no-qr", "--state-dir", dir, "--wait-host", "soon"])).rejects.toThrow(
        /--wait-host wants a positive number of seconds/,
      );
    });
  });
});
