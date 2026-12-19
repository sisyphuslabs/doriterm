import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { FolderConnection } from "./read-folder.ts";
import { act, createRef, startTransition, Suspense, use, useImperativeHandle } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type FileTree, useFileTree } from "./use-file-tree.ts";

type ExecReply = { readonly code: number; readonly stdout: string; readonly stderr: string };

const encode = (text: string): string => btoa(text);

function fakeConnection() {
  const pending: {
    readonly argv: readonly string[];
    readonly on: string | null;
    readonly path: string;
    readonly kind: "dir" | "marks";
    readonly done: PromiseWithResolvers<ExecReply>;
  }[] = [];

  const connection: FolderConnection = {
    call(_method, params) {
      const done = Promise.withResolvers<ExecReply>();
      const script = params.argv[2] ?? "";
      const path = params.argv[4] ?? "";
      const kind = script.includes("rev-parse") ? ("marks" as const) : ("dir" as const);
      pending.push({ argv: params.argv, on: params.on ?? null, path, kind, done });
      return done.promise;
    },
  };

  return { connection, pending };
}

let root: Root;

beforeEach(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  }
});

describe("useFileTree lifecycle seam (#3421)", () => {
  test("changing root or machine clears old tree synchronously on transition and drops stale async results", async () => {
    const { connection, pending } = fakeConnection();
    const snapshots: FileTree[] = [];

    function Harness(props: {
      readonly root: string;
      readonly on: string | null;
      readonly expanded?: readonly string[];
    }) {
      const tree = useFileTree(connection, props.root, props.on, props.expanded);
      snapshots.push(tree);
      return null;
    }

    await act(async () => {
      root.render(<Harness root="/local-a" on={null} />);
    });

    // Resolve /local-a folder and git marks.
    const dirA = pending.find((p) => p.kind === "dir" && p.path === "/local-a");
    const marksA = pending.find((p) => p.kind === "marks" && p.path === "/local-a");
    expect(dirA).toBeDefined();
    expect(marksA).toBeDefined();

    await act(async () => {
      dirA?.done.resolve({ code: 0, stdout: encode("f\told.txt\0"), stderr: "" });
      marksA?.done.resolve({ code: 0, stdout: encode("/local-a\0 M old.txt\0"), stderr: "" });
    });

    expect(snapshots.at(-1)?.state.folders.get("")).toEqual({
      phase: "read",
      entries: [{ kind: "file", name: "old.txt" }],
      limited: false,
    });
    expect(snapshots.at(-1)?.marks?.top).toBe("/local-a");

    // Start a second read on /local-a before switching machines (simulate late-arriving refresh/folder read).
    const beforeSwitchCount = snapshots.length;
    await act(async () => {
      snapshots.at(-1)?.toggle("sub");
    });
    const staleSub = pending.find((p) => p.kind === "dir" && p.path === "/local-a/sub");
    expect(staleSub).toBeDefined();

    // Switch to remote machine "box" at "~": the VERY FIRST render after switching must NOT show old.txt or old marks.
    snapshots.length = 0;
    await act(async () => {
      root.render(<Harness root="~" on="box" />);
    });
    expect(snapshots.length).toBeGreaterThan(0);
    for (const snap of snapshots) {
      expect(snap.state.folders.get("")?.phase).toBe("reading");
      expect(snap.marks).toBeNull();
    }

    // Late resolution from /local-a/sub must be ignored on box:~.
    await act(async () => {
      staleSub?.done.resolve({ code: 0, stdout: encode("f\tstale.txt\0"), stderr: "" });
    });
    expect(snapshots.at(-1)?.state.folders.has("sub")).toBe(false);
    expect(beforeSwitchCount).toBeGreaterThan(0);

    // Resolve box:~ and verify clean display.
    const dirBox = pending.find((p) => p.kind === "dir" && p.on === "box" && p.path === "~");
    await act(async () => {
      dirBox?.done.resolve({ code: 0, stdout: encode("f\tremote.txt\0"), stderr: "" });
    });
    expect(snapshots.at(-1)?.state.folders.get("")).toEqual({
      phase: "read",
      entries: [{ kind: "file", name: "remote.txt" }],
      limited: false,
    });
  });

  test("unmount invalidates in-flight folder and marks reads, and root changes never apply old followExpanded diffs", async () => {
    const { connection, pending } = fakeConnection();
    let latest: FileTree | null = null;

    function Harness(props: { readonly root: string; readonly expanded: readonly string[] }) {
      latest = useFileTree(connection, props.root, null, props.expanded);
      return null;
    }

    await act(async () => {
      root.render(<Harness root="/first" expanded={["old-dir"]} />);
    });

    // Switch root AND change expanded in the same render: followExpanded must NOT load "old-dir" on /second.
    const countBefore = pending.length;
    await act(async () => {
      root.render(<Harness root="/second" expanded={["new-dir"]} />);
    });

    const newCalls = pending.slice(countBefore);
    expect(newCalls.filter((c) => c.kind === "dir").map((c) => c.path)).toEqual(["/second", "/second/new-dir"]);
    expect(newCalls.some((c) => c.path.includes("old-dir"))).toBe(false);

    // Unmount while /second reads are still pending, then resolve them: must not throw or mutate after unmount.
    const snapshotBeforeUnmount = latest;
    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      for (const req of newCalls) {
        req.done.resolve({ code: 0, stdout: encode("f\tafter-unmount.txt\0"), stderr: "" });
      }
    });
    expect(latest).toBe(snapshotBeforeUnmount);
  });
});

test("refresh while a switch suspends reads only the folders open in the visible tree", async () => {
  const { connection, pending } = fakeConnection();
  const block = Promise.withResolvers<void>();
  const visible = createRef<FileTree>();

  function Tree({ next }: { readonly next: boolean }) {
    const tree = useFileTree(connection, next ? "/second" : "/first", null, next ? ["hidden"] : ["open"]);
    useImperativeHandle(visible, () => tree, [tree]);
    if (next) use(block.promise);
    return null;
  }

  await act(async () =>
    root.render(
      <Suspense fallback={null}>
        <Tree next={false} />
      </Suspense>,
    ),
  );
  await act(async () =>
    startTransition(() =>
      root.render(
        <Suspense fallback={null}>
          <Tree next />
        </Suspense>,
      ),
    ),
  );
  const before = pending.length;
  visible.current?.refresh();
  const folders = pending
    .slice(before)
    .filter((call) => call.kind === "dir")
    .map((call) => call.path);
  expect(folders).toEqual(["/first", "/first/open"]);
});
