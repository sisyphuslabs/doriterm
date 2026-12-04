import { describe, expect, test } from "bun:test";
import { expandHome, foldBreadcrumbs, normalizeFolder, parentFolder, pathSegments, underFolder } from "./files-path.ts";
import { relativeTo } from "./use-file-tree.ts";

describe("Files path segments, home aliases, and parent navigation (#3421)", () => {
  test("aliases known home paths (including symlink aliases) to ~ while preserving navigable paths", () => {
    expect(pathSegments("/home/me", ["/home/me"])).toEqual([{ label: "~", path: "~" }]);
    expect(pathSegments("/home/me/work/app/", ["/home/me"])).toEqual([
      { label: "~", path: "~" },
      { label: "work", path: "/home/me/work" },
      { label: "app", path: "/home/me/work/app" },
    ]);
    expect(pathSegments("/private/tmp/h/site/src", ["/tmp/h", "/private/tmp/h"])).toEqual([
      { label: "~", path: "~" },
      { label: "site", path: "/private/tmp/h/site" },
      { label: "src", path: "/private/tmp/h/site/src" },
    ]);
    // Prefix boundary: /home/meow is NOT under /home/me.
    expect(pathSegments("/home/meow/x", ["/home/me"])).toEqual([
      { label: "/", path: "/" },
      { label: "home", path: "/home" },
      { label: "meow", path: "/home/meow" },
      { label: "x", path: "/home/meow/x" },
    ]);
  });

  test("handles symbolic ~ paths and absolute outside-home paths using / root", () => {
    expect(pathSegments("~", [])).toEqual([{ label: "~", path: "~" }]);
    expect(pathSegments("~/a/b", [])).toEqual([
      { label: "~", path: "~" },
      { label: "a", path: "~/a" },
      { label: "b", path: "~/a/b" },
    ]);
    expect(pathSegments("/", ["/home/me"])).toEqual([{ label: "/", path: "/" }]);
    expect(pathSegments("/etc/nginx/conf.d", ["/home/me"])).toEqual([
      { label: "/", path: "/" },
      { label: "etc", path: "/etc" },
      { label: "nginx", path: "/etc/nginx" },
      { label: "conf.d", path: "/etc/nginx/conf.d" },
    ]);
  });

  test("Alt+ArrowUp parentFolder returns parent and left child; root stays root", () => {
    expect(parentFolder("/", ["/home/me"])).toBeNull();
    expect(parentFolder("/etc", ["/home/me"])).toEqual({ folder: "/", left: "etc" });
    expect(parentFolder("/etc/nginx/conf.d/", ["/home/me"])).toEqual({ folder: "/etc/nginx", left: "conf.d" });
    expect(parentFolder("~/work/app", ["/home/me"])).toEqual({ folder: "~/work", left: "app" });
    expect(parentFolder("~/work", ["/home/me"])).toEqual({ folder: "~", left: "work" });
    expect(parentFolder("~", ["/home/me"])).toEqual({ folder: "/home", left: "me" });
    expect(parentFolder("~", [])).toBeNull();
    expect(parentFolder("~", ["/"])).toBeNull();
  });

  test("normalizeFolder, underFolder, expandHome, and relativeTo handle root and symbolic ~ cleanly", () => {
    expect(normalizeFolder("///")).toBe("/");
    expect(normalizeFolder("~/a//b/")).toBe("~/a/b");
    expect(underFolder("/", "etc/hosts")).toBe("/etc/hosts");
    expect(underFolder("~", "README.md")).toBe("~/README.md");
    expect(expandHome("~/a/b", ["/Users/alice"])).toBe("/Users/alice/a/b");
    expect(expandHome("~", ["/Users/alice"])).toBe("/Users/alice");
    expect(expandHome("/etc/hosts", ["/Users/alice"])).toBe("/etc/hosts");
    expect(relativeTo("/home/me/repo", "~/repo/src", ["/home/me"])).toBe("src");
    expect(relativeTo("/private/tmp/h/repo", "~/repo", ["/tmp/h", "/private/tmp/h"])).toBe("");
  });
});

describe("foldBreadcrumbs width-based folding (#3421)", () => {
  const segs = pathSegments("~/alpha/beta/gamma/current", []);
  // widths: ~ (20), alpha (50), beta (50), gamma (50), current (70), sep=10, ellipsis=24
  const widths = [20, 50, 50, 50, 70];

  test("keeps all segments visible when they fit", () => {
    // Full width = 20+50+50+50+70 + 4*10 = 280
    const res = foldBreadcrumbs(segs, widths, 10, 24, 280);
    expect(res.root?.label).toBe("~");
    expect(res.folded).toEqual([]);
    expect(res.tail.map((s) => s.label)).toEqual(["alpha", "beta", "gamma", "current"]);
  });

  test("folds whole middle ancestors left-to-right as available width shrinks", () => {
    // Fold 1 (alpha): ~ / … / beta / gamma / current = 20 + 24 + 50 + 50 + 70 + 4*10 = 254
    const fold1 = foldBreadcrumbs(segs, widths, 10, 24, 260);
    expect(fold1.root?.label).toBe("~");
    expect(fold1.folded.map((s) => s.label)).toEqual(["alpha"]);
    expect(fold1.tail.map((s) => s.label)).toEqual(["beta", "gamma", "current"]);

    // Fold 2 (alpha, beta): ~ / … / gamma / current = 20 + 24 + 50 + 70 + 3*10 = 194
    const fold2 = foldBreadcrumbs(segs, widths, 10, 24, 200);
    expect(fold2.root?.label).toBe("~");
    expect(fold2.folded.map((s) => s.label)).toEqual(["alpha", "beta"]);
    expect(fold2.tail.map((s) => s.label)).toEqual(["gamma", "current"]);

    // Fold 3 (alpha, beta, gamma): ~ / … / current = 20 + 24 + 70 + 2*10 = 134
    const fold3 = foldBreadcrumbs(segs, widths, 10, 24, 150);
    expect(fold3.root?.label).toBe("~");
    expect(fold3.folded.map((s) => s.label)).toEqual(["alpha", "beta", "gamma"]);
    expect(fold3.tail.map((s) => s.label)).toEqual(["current"]);
  });

  test("never folds the current folder even when narrower than [root, …, current]", () => {
    // Tight width (110 < 134): folds root (~) into ellipsis too, keeping current intact.
    const tight = foldBreadcrumbs(segs, widths, 10, 24, 110);
    expect(tight.root).toBeNull();
    expect(tight.folded.map((s) => s.label)).toEqual(["~", "alpha", "beta", "gamma"]);
    expect(tight.tail.map((s) => s.label)).toEqual(["current"]);
  });

  test("a two-segment path can fold its root when the current folder needs the width", () => {
    const segments = pathSegments("~/current", []);
    const tight = foldBreadcrumbs(segments, [40, 90], 10, 24, 125);
    expect(tight.root).toBeNull();
    expect(tight.folded.map((segment) => segment.label)).toEqual(["~"]);
    expect(tight.tail.map((segment) => segment.label)).toEqual(["current"]);
  });
});
