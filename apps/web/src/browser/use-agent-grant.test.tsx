import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { APP_INSTANCE, useAgentGrant, type PaneGrant } from "./use-agent-grant.ts";

// bun test has no DOM: React's client renderer reads `window` and a container, as in use-tab-opening.test.tsx.
const view = { HTMLIFrameElement: function NoFrame() {}, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view, document: view.document });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window", "document"]) Reflect.deleteProperty(globalThis, key);
});

const KEY = "a".repeat(64);

function fakeBrowser(grantImpl: (id: string, key: string) => Promise<{ readonly port: number }>): {
  readonly browser: DesktopBrowser;
  readonly granted: { readonly id: string; readonly key: string }[];
  readonly revoked: string[];
} {
  const granted: { readonly id: string; readonly key: string }[] = [];
  const revoked: string[] = [];
  const browser: DesktopBrowser = {
    show: async () => undefined,
    hide: async () => undefined,
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
    grant: async (id, key) => {
      granted.push({ id, key });
      return grantImpl(id, key);
    },
    revoke: async (id) => {
      revoked.push(id);
    },
  };
  return { browser, granted, revoked };
}

function Harness({
  browser,
  id,
  grant,
  placed,
  answer,
}: {
  readonly browser: DesktopBrowser;
  readonly id: string;
  readonly grant: PaneGrant | null;
  readonly placed: boolean;
  readonly answer: (key: string, endpoint: BrowserEndpoint) => void;
}) {
  useAgentGrant(browser, id, grant, placed, answer);
  return null;
}

describe("useAgentGrant (#3207, #3381)", () => {
  test("a re-render with a fresh answer callback while grant IPC is in flight does not cancel or re-grant", async () => {
    const first = Promise.withResolvers<{ readonly port: number }>();
    const { browser, granted } = fakeBrowser(() => first.promise);
    const answers: { readonly key: string; readonly endpoint: BrowserEndpoint }[] = [];
    const grant: PaneGrant = { driver: "review-agent", key: KEY, answeredBy: null };

    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={grant}
          placed
          answer={(key, endpoint) => void answers.push({ key, endpoint })}
        />,
      );
    });
    expect(granted).toHaveLength(1);

    // Parent re-renders with a new inline callback before grant IPC resolves.
    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={grant}
          placed
          answer={(key, endpoint) => void answers.push({ key, endpoint })}
        />,
      );
    });
    expect(granted).toHaveLength(1);

    await act(async () => {
      first.resolve({ port: 41001 });
      await first.promise;
    });
    expect(answers).toEqual([{ key: KEY, endpoint: { port: 41001, app: APP_INSTANCE } }]);
  });

  test("remounting after unmount re-opens a grant that this page load answered before its port closed", async () => {
    let nextPort = 42000;
    const { browser, granted, revoked } = fakeBrowser(async () => ({ port: ++nextPort }));
    const answers: BrowserEndpoint[] = [];

    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={{ driver: "review-agent", key: KEY, answeredBy: null }}
          placed
          answer={(_key, endpoint) => void answers.push(endpoint)}
        />,
      );
    });
    expect(granted).toHaveLength(1);
    expect(answers).toEqual([{ port: 42001, app: APP_INSTANCE }]);

    // Unmount revokes the grant and closes port 42001.
    await act(async () => {
      root.render(null);
    });
    expect(revoked).toEqual(["tb/p1"]);

    // Remount sees the hold still naming APP_INSTANCE from before the unmount: must re-open and publish the fresh port.
    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={{ driver: "review-agent", key: KEY, answeredBy: APP_INSTANCE }}
          placed
          answer={(_key, endpoint) => void answers.push(endpoint)}
        />,
      );
    });
    expect(granted).toHaveLength(2);
    expect(answers).toEqual([
      { port: 42001, app: APP_INSTANCE },
      { port: 42002, app: APP_INSTANCE },
    ]);
  });

  test("a grant answered by another app instance is left alone", async () => {
    const { browser, granted } = fakeBrowser(async () => ({ port: 43001 }));
    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={{ driver: "review-agent", key: KEY, answeredBy: "other-app-instance" }}
          placed
          answer={() => undefined}
        />,
      );
    });
    expect(granted).toHaveLength(0);
  });

  test("unmounting while grant IPC is in flight revokes the pane once IPC resolves", async () => {
    const pending = Promise.withResolvers<{ readonly port: number }>();
    const { browser, revoked } = fakeBrowser(() => pending.promise);
    const answers: BrowserEndpoint[] = [];

    await act(async () => {
      root.render(
        <Harness
          browser={browser}
          id="tb/p1"
          grant={{ driver: "review-agent", key: KEY, answeredBy: null }}
          placed
          answer={(_key, endpoint) => void answers.push(endpoint)}
        />,
      );
    });

    await act(async () => {
      root.render(null);
    });

    await act(async () => {
      pending.resolve({ port: 44001 });
      await pending.promise;
    });
    expect(answers).toEqual([]);
    expect(revoked).toEqual(["tb/p1"]);
  });
});
