import { describe, expect, test } from "bun:test";
import { CloseCode } from "@doriface/relay-client";
import { validateEvent } from "@doriface/telemetry-schema";
import { closeCategoryOf } from "./event-mapping.ts";

describe("closeCategoryOf", () => {
  test.each([
    [CloseCode.Normal, "normal"],
    [CloseCode.HostOffline, "host_offline"],
    [CloseCode.UplinkReplaced, "uplink_replaced"],
    [CloseCode.CryptoFailure, "auth_refused"],
    [CloseCode.UnknownDevice, "auth_refused"],
    [CloseCode.RelayAuthFailed, "auth_refused"],
    [CloseCode.IdleTimeout, "timeout"],
    [CloseCode.MessageTooBig, "backpressure"],
    [undefined, "network_error"],
    [CloseCode.RateLimited, "other"],
    [CloseCode.GoingAway, "other"],
  ] as const)("close code %p is %p", (code, category) => {
    expect(closeCategoryOf(code)).toBe(category);
  });

  test("a close this client made is client_closed whatever code the socket gave", () => {
    expect(closeCategoryOf(undefined, true)).toBe("client_closed");
    expect(closeCategoryOf(CloseCode.HostOffline, true)).toBe("client_closed");
  });

  test("every category is a value the closed schema accepts", () => {
    const codes = [...Object.values(CloseCode), undefined];
    const categories = new Set([...codes.map((code) => closeCategoryOf(code)), closeCategoryOf(undefined, true)]);
    for (const category of categories) {
      expect(
        validateEvent("omo.doriterm_session_closed", {
          "log.record.uid": "00000000-0000-4000-8000-000000000001",
          "omo.traffic": "product",
          "omo.close_category": category,
          "omo.transport": "relay",
        }),
      ).toEqual({ ok: true });
    }
  });
});
