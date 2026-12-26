import { describe, expect, test } from "bun:test";
import type { Breadcrumb, ErrorEvent } from "@sentry/core";
import { scrubBreadcrumb, scrubEvent, scrubFrameText, scrubText } from "./scrub.ts";

const SECRETS = {
  ptyOutput: "\u001b[1;32muser@box\u001b[0m:~$ cat notes.txt\r\nmy-plan-for-world-domination\u001b]0;title\u0007",
  command: "Command failed: git push https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/me/secret-repo",
  env: "OPENAI_API_KEY=sk-live-0123456789abcdefghijklmnop and DATABASE_URL=postgres://u:p@db/x",
  vault: "vault value: correct-horse-battery-staple",
  roomId: "room 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 closed",
  uuid: "session 3fa85f64-5717-4562-b3fc-2c963f66afa6 dropped",
  pairingCode: "typed code 7KQ4 M2XD was refused, and 7KQ4-M2XD too",
  relayToken: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXNpZ25hdHVyZQ",
  apiToken: "token xoxb-1234567890-abcdefghijkl and gho_abcdefghijklmnopqrstuvwxyz0123",
  homeMac: "ENOENT: no such file, open '/Users/alice/projects/secret/config.json'",
  homeLinux: "at /home/bob/.config/doriface-host/host-keys.json",
  homeWindows: "C:\\Users\\carol\\AppData\\Roaming\\Doriterm\\state.json",
  query: "fetch failed: https://relay.example/v1/session?token=abc123&host=h#k=fragment-secret",
  pairingLink: "doriface://pair#h=host&k=key&s=sig&p=link-secret-value",
  cookie: "cookie: sid=very-secret-session-id",
  ip: "connect ECONNREFUSED 192.168.1.23:7681 and [2001:db8::1]:443",
} as const;

const LEAKS = [
  "my-plan-for-world-domination",
  "notes.txt",
  "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  "secret-repo",
  "sk-live-0123456789abcdefghijklmnop",
  "u:p@db",
  "correct-horse-battery-staple",
  "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "7KQ4 M2XD",
  "7KQ4-M2XD",
  "eyJhbGciOiJIUzI1NiJ9",
  "xoxb-1234567890-abcdefghijkl",
  "gho_abcdefghijklmnopqrstuvwxyz0123",
  "alice",
  "bob",
  "carol",
  "token=abc123",
  "fragment-secret",
  "link-secret-value",
  "very-secret-session-id",
  "192.168.1.23",
  "2001:db8::1",
];

const leaksIn = (value: unknown): readonly string[] => {
  const text = JSON.stringify(value);
  return LEAKS.filter((leak) => text.includes(leak));
};

describe("scrubText", () => {
  for (const [category, input] of Object.entries(SECRETS)) {
    test(`leaks nothing from ${category}`, () => {
      expect(leaksIn(scrubText(input))).toEqual([]);
    });
  }

  test("keeps the shape of an ordinary error message", () => {
    expect(scrubText("Cannot read properties of undefined (reading 'width')")).toBe(
      "Cannot read properties of undefined (reading 'width')",
    );
    expect(scrubText("at render (https://app.doriterm.com/assets/index-3f2a.js:12:34)")).toBe(
      "at render (https://app.doriterm.com/assets/index-3f2a.js:12:34)",
    );
  });
});

function hostileEvent(): ErrorEvent {
  return {
    type: undefined,
    event_id: "0123456789abcdef0123456789abcdef",
    level: "error",
    platform: "javascript",
    release: "doriterm@0.1.30",
    environment: "production",
    server_name: "alice-macbook.local",
    message: SECRETS.command,
    user: { id: "u1", email: "alice@example.com", ip_address: "192.168.1.23" },
    request: {
      url: SECRETS.query,
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.x.y", Cookie: "sid=very-secret-session-id" },
      cookies: { sid: "very-secret-session-id" },
      query_string: "token=abc123",
    },
    extra: { terminal: SECRETS.ptyOutput, env: SECRETS.env },
    tags: { surface: "web", room: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" },
    contexts: {
      os: { name: "macOS", version: "26.1" },
      device: { name: "alice's MacBook" },
      custom: { vault: SECRETS.vault },
    },
    breadcrumbs: [{ category: "console", message: SECRETS.ptyOutput }],
    exception: {
      values: [
        {
          type: "Error",
          value: `${SECRETS.homeMac} while pairing with ${SECRETS.pairingCode}`,
          stacktrace: {
            frames: [
              {
                filename: "/Users/alice/projects/doriterm/apps/host/src/pair.ts",
                abs_path: "/Users/alice/projects/doriterm/apps/host/src/pair.ts",
                function: "pair",
                lineno: 10,
                colno: 3,
                in_app: true,
                context_line: "const code = '7KQ4 M2XD';",
                pre_context: ["const token = 'sk-live-0123456789abcdefghijklmnop';"],
                vars: { secret: "correct-horse-battery-staple" },
              },
              { filename: SECRETS.query, function: "fetch", lineno: 1, colno: 1 },
            ],
          },
        },
      ],
    },
  };
}

describe("scrubEvent", () => {
  test("leaks nothing from any field of a hostile event", () => {
    expect(leaksIn(scrubEvent(hostileEvent(), "desktop-main"))).toEqual([]);
  });

  test("the only user field is the id it is given, and Sentry is told not to add an address", () => {
    const event = scrubEvent({ ...hostileEvent(), sdk: { name: "sentry", version: "1" } }, "web", "c".repeat(64));
    expect(event.user).toEqual({ id: "c".repeat(64) });
    expect(event.sdk?.settings).toEqual({ infer_ip: "never" });
    expect(leaksIn(event)).toEqual([]);
  });

  test("keeps what makes the error useful and tags its surface", () => {
    const event = scrubEvent(hostileEvent(), "desktop-main");
    expect(event.exception?.values?.[0]?.type).toBe("Error");
    expect(event.exception?.values?.[0]?.stacktrace?.frames?.[0]).toEqual({
      filename: "/Users/~/projects/doriterm/apps/host/src/pair.ts",
      abs_path: "/Users/~/projects/doriterm/apps/host/src/pair.ts",
      function: "pair",
      lineno: 10,
      colno: 3,
      in_app: true,
    });
    expect(event.tags).toEqual({ surface: "desktop-main" });
    expect(event.contexts).toEqual({ os: { name: "macOS", version: "26.1" } });
    expect(event.release).toBe("doriterm@0.1.30");
    expect(event.user).toBeUndefined();
    expect(event.request).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    expect(event.breadcrumbs).toEqual([]);
  });
});

describe("Windows line endings", () => {
  test("a multi-line error with CRLF is ordinary text, not terminal output", () => {
    expect(scrubText("TypeError: x is undefined\r\n    at render (app.js:1:2)")).toBe(
      "TypeError: x is undefined\r\n    at render (app.js:1:2)",
    );
  });

  test("an ANSI sequence still marks the whole string as terminal output", () => {
    expect(scrubText("ok\r\n\u001b[31mred\u001b[0m")).toBe("[terminal output]");
  });
});

describe("stack frames", () => {
  const HASHED = "https://app.doriterm.com/assets/terminal-pane-AbCdEfGhIjKlMnOpQrStUvWxYz012345.js";
  const LONG_NAME = "handleRelaySessionResumeAfterUplinkReplacement";

  test("keep hashed asset names and long function names", () => {
    expect(scrubFrameText(HASHED)).toBe(HASHED);
    expect(scrubFrameText(LONG_NAME)).toBe(LONG_NAME);
    const event = scrubEvent(
      {
        type: undefined,
        exception: {
          values: [{ type: "Error", value: "x", stacktrace: { frames: [{ filename: HASHED, function: LONG_NAME }] } }],
        },
      },
      "web",
    );
    expect(event.exception?.values?.[0]?.stacktrace?.frames).toEqual([{ filename: HASHED, function: LONG_NAME }]);
  });

  test("still scrub home paths, queries, fragments, URL credentials and tokens", () => {
    expect(scrubFrameText("/home/bob/doriterm/apps/host/src/pair.ts")).toBe("/home/~/doriterm/apps/host/src/pair.ts");
    expect(scrubFrameText("C:\\Users\\carol\\Doriterm\\main.js")).toBe("C:\\Users\\~\\Doriterm\\main.js");
    expect(scrubFrameText("https://u:p@app.doriterm.com/assets/a.js?token=abc#k=secret")).toBe(
      "https://app.doriterm.com/assets/a.js",
    );
    expect(
      leaksIn(scrubFrameText("at ghp_abcdefghijklmnopqrstuvwxyz0123456789 eyJhbGciOiJIUzI1NiJ9.eyJ4IjoxfQ")),
    ).toEqual([]);
  });
});

describe("debug_meta", () => {
  test("keeps only source-map images, so injected debug ids still match the uploaded maps", () => {
    const event = scrubEvent(
      {
        type: undefined,
        debug_meta: {
          images: [
            {
              type: "sourcemap",
              debug_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
              code_file: "/Users/alice/app/main.js",
            },
            { type: "macho", debug_id: "x", image_addr: "0x0", code_file: "/Users/alice/lib.dylib" },
          ],
        },
      },
      "desktop-main",
    );
    expect(event.debug_meta).toEqual({
      images: [
        { type: "sourcemap", debug_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", code_file: "/Users/~/app/main.js" },
      ],
    });
  });
});

describe("scrubBreadcrumb", () => {
  test("drops console and dom breadcrumbs", () => {
    expect(scrubBreadcrumb({ category: "console", message: "hi" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: "button" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.input", message: "typed" })).toBeNull();
  });

  test("keeps another breadcrumb's scrubbed message and nothing of its data", () => {
    const crumb: Breadcrumb = {
      category: "navigation",
      message: SECRETS.query,
      data: { from: SECRETS.query, to: "/settings" },
      timestamp: 1,
    };
    const kept = scrubBreadcrumb(crumb);
    expect(leaksIn(kept)).toEqual([]);
    expect(kept).toEqual({
      category: "navigation",
      message: "fetch failed: https://relay.example/v1/session",
      timestamp: 1,
    });
  });
});
