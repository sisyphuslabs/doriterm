import { describe, expect, test } from "bun:test";
import { existsSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coreError, DoritermError } from "../src/errors.ts";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { meshApi } from "../src/mesh.ts";
import { scratchDir } from "./support/scratch.ts";

const SECRET = "doriface://pair#h=abc&p=TOPSECRETTOPSECRET";

/** A host that makes the invite's file, as the running one does. */
const invited = () => {
  const file = join(scratchDir(), "invite");
  writeFileSync(file, `${SECRET}\n`, { mode: 0o600 });
  return { file, fingerprint: "1A2B 3C4D", expiresAt: 0 };
};

const host = (answer: (request: Raw) => unknown = invited) => {
  const sent: Raw[] = [];
  const control: Control = (request) => {
    sent.push(request);
    return Promise.resolve().then(() => answer(request));
  };
  return { sent, control };
};

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

describe("an invite", () => {
  test("is a file the host made: its path is told, its link only to the step that hands it on", async () => {
    const { sent, control } = host();
    const mesh = meshApi(control);

    const invite = await mesh.invite({ ttl: 30_000, scope: "browser" });
    const offered = await mesh.offered((opened) => opened);

    expect(Object.keys(invite).toSorted()).toEqual(["expires", "file", "fingerprint"]);
    expect(JSON.stringify(invite)).not.toContain("TOPSECRET");
    expect(offered.link).toBe(SECRET);
    const link = { relay: "wss://relay-doriface.omo.dev" };
    expect(sent).toEqual([
      { op: "mesh-pair", auto: true, ttlMs: 30_000, scope: "browser", link },
      { op: "mesh-pair", auto: true, link },
    ]);
  });

  test("a reply without a file, and a file without a link, are typed errors", async () => {
    const older = { linkSecret: "s".repeat(43), expiresAt: 0 };
    const gone = { ...invited(), file: join(scratchDir(), "gone") };

    expect(await kindOf(meshApi(host(() => older).control).invite())).toBe("bad_reply");
    expect(await kindOf(meshApi(host(() => gone).control).offered((opened) => opened))).toBe(
      "bad_reply",
    );
  });
});

describe("a path that holds no invite", () => {
  test("joining from a missing path or a folder is a usage error and sends nothing", async () => {
    const { sent, control } = host();
    const dir = scratchDir();
    const mesh = meshApi(control);

    const kinds = await Promise.all(
      [join(dir, "nope"), dir].map((path) =>
        mesh.join(path).then(
          () => "resolved",
          (error: unknown) => (error instanceof DoritermError ? error.code : "untyped"),
        ),
      ),
    );

    expect(kinds).toEqual(["usage", "usage"]);
    expect(sent).toEqual([]);
    expect(existsSync(dir)).toBe(true);
  });
});

describe("joining from a path that is not a plain invite", () => {
  test("a file that does not start with a link or code is refused and left as it is", async () => {
    const { sent, control } = host();
    const file = join(scratchDir(), "notes.txt");
    writeFileSync(file, "shopping list\nmilk\n");

    const error = await meshApi(control)
      .join(file)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.code : error).toBe("usage");
    expect(existsSync(file)).toBe(true);
    expect(sent).toEqual([]);
  });

  test("a first line that only looks like a pairing code is not one when more follows", async () => {
    const { sent, control } = host();
    const dir = scratchDir();
    writeFileSync(join(dir, "list.txt"), "Shopping\nmilk\neggs\n");
    writeFileSync(join(dir, "code.txt"), "\n  7KQ2-M9XP \n\n");

    const refused = await meshApi(control)
      .join(join(dir, "list.txt"))
      .catch((thrown: unknown) => thrown);
    await meshApi(control).join(join(dir, "code.txt"));

    expect(refused instanceof DoritermError ? refused.kind : refused).toBe("usage");
    expect(existsSync(join(dir, "list.txt"))).toBe(true);
    expect(sent.map((request) => request["target"])).toEqual(["7KQ2-M9XP"]);
    expect(existsSync(join(dir, "code.txt"))).toBe(false);
  });

  test("a link to the invite leaves neither the link nor the file it points at", async () => {
    const { control } = host(() => ({ meshId: "m", hostId: "h" }));
    const dir = scratchDir();
    writeFileSync(join(dir, "invite"), `${SECRET}\n`, { mode: 0o600 });
    symlinkSync(join(dir, "invite"), join(dir, "pointer"));

    await meshApi(control).join(join(dir, "pointer"));

    expect([existsSync(join(dir, "pointer")), existsSync(join(dir, "invite"))]).toEqual([
      false,
      false,
    ]);
  });
});

describe("joining with a pasted invite", () => {
  const WEB = SECRET.replace("doriface://", "https://app.example/");

  test.each([
    ["the command", `doriterm join '${SECRET}'`, SECRET],
    ["a link after a space", ` ${SECRET}\n`, SECRET],
    ["a quoted link", `"${SECRET}"`, SECRET],
    ["a web link", WEB, WEB],
  ])("%s sends its link", async (_, pasted, link) => {
    const { sent, control } = host();

    await meshApi(control).join(pasted);

    expect(sent.map((request) => request["target"])).toEqual([link]);
  });

  test.each([
    ["broken by a line end", SECRET.replace("#", "\n#")],
    ["without its start", SECRET.slice(SECRET.indexOf("#"))],
  ])("a link %s is refused and not repeated", async (_, pasted) => {
    const { sent, control } = host();

    const error = await meshApi(control)
      .join(pasted)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.kind : error).toBe("usage");
    expect(JSON.stringify([String(error), error])).not.toContain("TOPSECRET");
    expect(sent).toEqual([]);
  });
});

describe("joining from a file", () => {
  test("sends the first non-blank line and removes the file", async () => {
    const file = join(scratchDir(), "link");
    writeFileSync(file, `\n  ${SECRET}  \nsecond line\n`, { mode: 0o600 });
    const joined = host(() => ({ meshId: "m", hostId: "h" }));

    expect(await meshApi(joined.control).join(file)).toEqual({
      meshId: "m",
      hostId: "h",
    });
    expect(joined.sent.map((request) => request["target"])).toEqual([SECRET]);
    expect(existsSync(file)).toBe(false);
  });

  test("a refusal removes the file and its message carries no part of the link", async () => {
    const file = join(scratchDir(), "link");
    writeFileSync(file, `'${SECRET}'\n`, { mode: 0o600 });
    const refusing: Control = (request) =>
      Promise.reject(
        coreError(
          "host_refused",
          `the host refused mesh-join: expected a hostId, got ${JSON.stringify(request["target"])}`,
        ),
      );

    const error = await meshApi(refusing)
      .join(file)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.code : error).toBe("host_refused");
    expect(String(error instanceof Error ? error.message : error)).not.toContain("TOPSECRET");
    expect(existsSync(file)).toBe(false);
  });
});
