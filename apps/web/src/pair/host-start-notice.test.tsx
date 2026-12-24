import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { HcInstallFailure } from "../desktop/bridge.ts";
import { HostStartNotice } from "./host-start-notice.tsx";

const draw = (installFailure: HcInstallFailure): string => {
  Reflect.set(globalThis, "doriface", { installHc: async () => ({}), chooseHc: async () => null });
  const failure = { code: "hc-binary-missing", message: "", details: "" };
  return renderToStaticMarkup(
    <HostStartNotice failure={failure} retrying={false} onRetry={() => undefined} installFailure={installFailure} />,
  );
};

afterEach(() => {
  Reflect.deleteProperty(globalThis, "doriface");
});

describe("a failed install of herdr-core", () => {
  test("says why and keeps Retry install", () => {
    const html = draw({ error: "checksum mismatch" });
    expect(html).toContain("Retry install");
    expect(html).toContain("checksum mismatch");
  });
});
