import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { inMeshAlready } from "../../../host/src/mesh/join-dial.ts";
import { admitMembers, ownOf, removeSides, side } from "../../../host/src/testing/join-harness.ts";
import { DEFAULT_SETTINGS } from "../connection/settings.ts";
import { AddThisComputerView, connectedHost } from "./add-this-computer.tsx";

const shown = (props: Partial<Parameters<typeof AddThisComputerView>[0]>): string =>
  renderToStaticMarkup(
    <AddThisComputerView
      step={{ kind: "ready" }}
      ready
      name="studio"
      fingerprint="AB5D27698730"
      onAdd={() => {}}
      {...props}
    />,
  );

afterEach(removeSides);

const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

// The refusal the host really writes for a join into a mesh it is in, with the leave command it sends beside it.
function hostRefusal(
  others = false,
  platform: NodeJS.Platform = process.platform,
): { readonly message: string; readonly leave: string } {
  const member = side("member");
  member.mesh.found(member.m.identity, ownOf(member));
  if (others) admitMembers(member, ["other"]);
  return inMeshAlready("m1", member.mesh.authorizeIndex(), member.dir, platform);
}

// The desktop bridge's platform decides the already sentence; a test renders with the shell it names, then restores it.
const withPlatform = (platform: string | undefined, run: () => string): string => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, "doriface");
  const previous: unknown = Reflect.get(globalThis, "doriface");
  if (platform === undefined) Reflect.deleteProperty(globalThis, "doriface");
  else Reflect.set(globalThis, "doriface", { platform });
  try {
    return run();
  } finally {
    if (had) Reflect.set(globalThis, "doriface", previous);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
};

describe("adding this computer from an app paired with another one (#5262)", () => {
  test("the button waits for the invite it joins with", () => {
    expect(shown({ ready: false })).toContain('disabled=""');
    expect(shown({})).not.toContain('disabled=""');
  });

  test("it names the computer that invites and shows its key's fingerprint", () => {
    const text = textOf(shown({}));
    expect(text).toContain("Invited by studio. Its key:");
    expect(text).toContain("AB5D27698730");
    expect(textOf(shown({ name: "" }))).toContain("Invited by the computer you are connected to.");
  });

  test("while the inviting computer asks for them, this one shows its six digits and where they are typed", () => {
    expect(textOf(shown({ step: { kind: "joining" } }))).not.toContain("six digits");
    const text = textOf(shown({ step: { kind: "joining", digits: "123 456" } }));
    expect(text).toContain("123 456");
    expect(text).toContain("This computer joins once they are typed on studio.");
  });

  test("an invite of another computer is refused in words, and the button cannot be pressed", () => {
    const html = shown({ ready: false, step: { kind: "done", answer: { refused: "other-host" } } });
    expect(html).toContain("not from the computer you are connected to");
    expect(html).toContain('disabled=""');
  });

  test("only a session encrypted to a host names a computer that may invite", () => {
    const own = { ...DEFAULT_SETTINGS, hostId: "h", hostKey: "k" };
    expect(connectedHost(own)).toEqual({ hostId: "h", hostKey: "k" });
    for (const none of [
      { ...own, mode: "loopback" as const },
      { ...own, hostKey: "" },
      { ...own, hostId: "" },
    ])
      expect(connectedHost(none)).toBeNull();
  });

  test("a refusal keeps the button and says why; a join ends in what happened", () => {
    const refused = shown({ step: { kind: "done", answer: { refused: "failed", reason: "in another mesh" } } });
    expect(refused).toContain("in another mesh");
    expect(refused).toContain("<button");
    expect(shown({ step: { kind: "done", answer: { joined: { meshId: "m1" } } } })).not.toContain("<button");
  });

  test("a multi-line error with a colon and no leave shows no copy button", () => {
    const html = shown({
      step: { kind: "done", answer: { refused: "failed", reason: "hc could not start: exit code 1\n<stderr>" } },
    });
    expect(html).toMatch(/hc could not start: exit code 1<br\s*\/?>&lt;stderr&gt;/);
    expect(html).not.toContain("data-copy-state");
    expect(html).not.toContain("<code");
    expect(html).not.toContain("Copy the command");
  });

  test("a real refusal from the host with its leave command shows the command on its own line", () => {
    const { message, leave } = hostRefusal();
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message, leave } } });
    expect(html).toContain("data-copy-state");
    expect(textOf(html)).toContain(leave);
    const prose = html.indexOf("then join again:");
    const code = html.indexOf("<code");
    const rest = html.indexOf("Phones and browsers of its own mesh");
    expect(prose).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(prose);
    expect(rest).toBeGreaterThan(code);
  });

  test("a real refusal whose text lacks the command shows the text whole, then the host's leave command", () => {
    const { message, leave } = hostRefusal(true);
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message, leave } } });
    expect(html).toContain(message);
    const prose = html.indexOf("this host is in mesh m1 already");
    const code = html.indexOf("<code");
    expect(prose).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(prose);
    expect(textOf(html)).toContain(leave);
    expect(html).toContain("data-copy-state");
  });

  test("an older host's refusal text without leave is shown whole, its line breaks kept and no copy button", () => {
    const { message } = hostRefusal();
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message } } });
    const [first, second] = message.split("\n");
    expect(textOf(html)).toContain(first ?? "");
    expect(textOf(html)).toContain(second ?? "");
    const prose = html.indexOf("then join again:");
    const lineBreak = html.indexOf("<br");
    const rest = html.indexOf("Phones and browsers");
    expect(prose).toBeGreaterThan(-1);
    expect(lineBreak).toBeGreaterThan(prose);
    expect(rest).toBeGreaterThan(lineBreak);
    expect(html).not.toContain("data-copy-state");
    expect(html).not.toContain("<code");
    expect(html).not.toContain("Copy the command");
  });

  test("an already-member answer says nothing changed and shows the leave command the host sent", () => {
    const html = shown({
      step: {
        kind: "done",
        answer: { joined: { meshId: "m1" }, already: true, leave: "doriface-host mesh leave --state-dir '/x'" },
      },
    });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).toContain("If it was disconnected from the mesh, leave it here first, then add it again.");
    expect(html).not.toContain("This computer was added");
    expect(textOf(html)).toContain("doriface-host mesh leave --state-dir '/x'");
    expect(html).toContain("data-copy-state");
  });

  test("an older host's already answer has no command to show", () => {
    const html = shown({ step: { kind: "done", answer: { joined: { meshId: "m1" }, already: true } } });
    expect(html).toContain("This computer is in this mesh already; nothing changed.");
    expect(html).not.toContain("This computer was added");
    expect(html).not.toContain("<code");
  });

  test("a Windows host refusal says PowerShell, from the host's own wording", () => {
    const { message, leave } = hostRefusal(false, "win32");
    const html = shown({ step: { kind: "done", answer: { refused: "failed", reason: message, leave } } });
    expect(html).toContain("To join another one, run this here in PowerShell, then join again:");
    expect(textOf(html)).toContain(leave);
    expect(html).toContain("data-copy-state");
  });

  test("the already sentence names PowerShell on Windows only", () => {
    const answer = {
      joined: { meshId: "m1" },
      already: true,
      leave: "doriface-host mesh leave --state-dir '/x'",
    } as const;
    const render = (): string => shown({ step: { kind: "done", answer } });
    for (const platform of ["linux", "darwin"]) {
      const html = withPlatform(platform, render);
      expect(html).toContain("If it was disconnected from the mesh, leave it here first, then add it again.");
      expect(html).not.toContain("PowerShell");
    }
    const windows = withPlatform("win32", render);
    expect(windows).toContain(
      "If it was disconnected from the mesh, leave it here first in PowerShell, then add it again.",
    );
    expect(windows).not.toContain("If it was disconnected from the mesh, leave it here first, then add it again.");
  });

  test("without a bridge platform, a PowerShell command still chooses the PowerShell sentence", () => {
    const leave = "& 'C:\\Program Files\\Doriterm\\doriface-host.exe' mesh leave --state-dir 'C:\\state'";
    const html = withPlatform(undefined, () =>
      shown({ step: { kind: "done", answer: { joined: { meshId: "m1" }, already: true, leave } } }),
    );
    expect(html).toContain(
      "If it was disconnected from the mesh, leave it here first in PowerShell, then add it again.",
    );
    expect(html).toContain("data-copy-state");
  });

  test("a gesture refusal names the button this card really has", () => {
    const html = shown({ step: { kind: "done", answer: { refused: "gesture" } } });
    expect(html).toContain("Click Add this computer again.");
    expect(html).not.toContain("Click Join this computer again.");
  });
});
