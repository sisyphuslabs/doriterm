import { expect, test } from "bun:test";
import {
  DEFAULT_TARGETS,
  LinkTargetStore,
  linkKind,
  targetLabel,
  targetsFor,
  usableTarget,
} from "./link-targets.ts";

const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
};

test("only http, https and mailto have a kind; any other scheme never reaches a setting", () => {
  expect(linkKind("https://example.com/a")).toBe("web");
  expect(linkKind("http://example.com")).toBe("web");
  expect(linkKind("mailto:a@example.com")).toBe("email");
  expect(linkKind("file:///etc/passwd")).toBeNull();
  expect(linkKind("javascript:alert(1)")).toBeNull();
});

test("a stored choice is kept only when it is a known target; anything else reads as the default", () => {
  const storage = memory();
  expect(new LinkTargetStore(storage).targets).toEqual(DEFAULT_TARGETS);
  storage.setItem("link-targets", "{not json");
  expect(new LinkTargetStore(storage).targets).toEqual(DEFAULT_TARGETS);
  storage.setItem("link-targets", JSON.stringify({ web: "copy", email: "explode" }));
  expect(new LinkTargetStore(storage).targets).toEqual({ web: "copy", email: "open", file: "open" });
});

test("a web link opens in a browser pane by default where panes exist, and in a new tab where they do not (#3201)", () => {
  expect(DEFAULT_TARGETS.web).toBe("pane");
  expect(usableTarget("web", DEFAULT_TARGETS.web, true)).toBe("pane");
  expect(usableTarget("web", DEFAULT_TARGETS.web, false)).toBe("open");
});

test("a stored choice stays as it was chosen; only the default moved (#3201)", () => {
  const storage = memory();
  storage.setItem("link-targets", JSON.stringify({ web: "open", email: "open", file: "open" }));
  expect(new LinkTargetStore(storage).targets.web).toBe("open");
});

test("only choices a person made are saved, so a later default still reaches the kinds they left alone (#3201)", () => {
  const storage = memory();
  new LinkTargetStore(storage).set("email", "copy");
  expect(JSON.parse(storage.items.get("link-targets") ?? "null")).toEqual({ email: "copy" });
  expect(new LinkTargetStore(storage).targets).toEqual({ ...DEFAULT_TARGETS, email: "copy" });
});

test("a choice is saved for the next load and every reader is told once", () => {
  const storage = memory();
  const store = new LinkTargetStore(storage);
  let told = 0;
  store.subscribe(() => (told += 1));
  store.set("web", "ask");
  store.set("web", "ask");
  expect(told).toBe(1);
  expect(new LinkTargetStore(storage).targets).toEqual({ ...DEFAULT_TARGETS, web: "ask" });
});

test("Open is named for where it goes: the system's browser in the desktop app, a new tab in a browser", () => {
  expect(targetLabel("web", "open", true)).toBe("System browser");
  expect(targetLabel("web", "open", false)).toBe("New tab");
  expect(targetLabel("email", "open", false)).toBe("Mail app");
  expect(targetLabel("email", "copy", false)).toBe("Copy address");
});

test("a browser pane is offered only for web links and only where panes exist; a stored pane choice elsewhere opens", () => {
  expect(targetsFor("web", true)).toEqual(["open", "pane", "ask", "copy"]);
  expect(targetsFor("web", false)).toEqual(["open", "ask", "copy"]);
  expect(targetsFor("file", true)).toEqual(["open", "ask", "copy"]);
  expect(usableTarget("web", "pane", false)).toBe("open");
  expect(usableTarget("web", "pane", true)).toBe("pane");
  expect(targetLabel("file", "open", false)).toBe("Viewer pane");
});
