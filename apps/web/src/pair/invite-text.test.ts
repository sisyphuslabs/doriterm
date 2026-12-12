import { expect, test } from "bun:test";
import { linkTarget } from "./fragment.ts";
import { CloseCode } from "@doriface/relay-client";
import { pairingFailureReason } from "./handshake.ts";
import { inviteIn, isOwnInvite } from "./invite-text.ts";

const LINK = "doriface://pair#h=host&k=key&s=sig&p=secret&r=wss://relay.example&m=1";
const FRAGMENT = LINK.slice(LINK.indexOf("#"));
/** The same link after a chat app carried it as text: every `&` escaped (#3253). */
const ESCAPED = "doriface://pair#h=host&amp;k=key&amp;s=sig&amp;p=secret&amp;r=wss://relay.example&amp;m=1";
/** A chat's whole paste: the escaped link wrapped as `<url|label>`, space around it (#3253). */
const CHATTED = `  <${ESCAPED}|studio>\n`;
/** The link with zero-width characters a chat or an editor can weave in around and inside it (#3253). */
const ZERO_WIDTHS = "\u200Bdoriface://pair#h=host&k=key&s=sig&p=sec\u200Bret&r=wss://relay.example&m=1\u200D";

// A chat app changes a link it carries as text (#3253): every `&` escaped, the link wrapped as `<url|label>`, zero-width
// characters, surrounding space. The field reads the link as its host printed it, not as the chat left it.
test.each([
  ["the bare link", LINK],
  ["the whole install line", `curl -fsSL https://get.doriterm.com | DORIFACE_JOIN='<${LINK}>' sh`],
  ["the install line without angle brackets", `curl -fsSL https://get.doriterm.com | DORIFACE_JOIN='${LINK}' sh`],
  ["the link with spaces around it", `  ${LINK}\n`],
  ["the link wrapped in angle brackets", `<${LINK}>`],
  ["a chat-wrapped link with a label behind its pipe", `<${LINK}|studio>`],
  ["the link with every & escaped by a chat app", ESCAPED],
  ["a whole chat paste, escaped and wrapped with a label and space around it", CHATTED],
  ["the link with zero-width characters around and inside it", ZERO_WIDTHS],
  ["a link with a mailto: prefix", "mailto:doriface://pair#h=host&k=key&s=sig&p=secret&r=wss://relay.example&m=1"],
])("%s gives the invite's fragment, and a mesh invite stays a mesh invite", (_name, pasted) => {
  expect(inviteIn(pasted)).toBe(FRAGMENT);
  expect(linkTarget(inviteIn(pasted))).toBe("mesh");
});

test("a typed code has no fragment and is passed on as typed, trimmed", () => {
  expect(inviteIn(" ABCD 2345 ")).toBe("ABCD 2345");
});

test.each([
  ["the selected host", { hostId: "host", members: [] }, true],
  ["a roster member", { hostId: "other", members: [{ hostId: "host" }] }, true],
  ["a host this app does not reach", { hostId: "other", members: [{ hostId: "third" }] }, false],
  ["an app with no host yet", { hostId: "", members: [] }, false],
])("an invite from %s is this app's own: %p", (_name, known, own) => {
  expect(isOwnInvite("host", known)).toBe(own);
});

// Q, 2026-11-27: on an iPhone Home Screen app, a tapped invite opens in Safari, which pairs and spends it.
test("a link refused as used names the Safari cause only in an installed iPhone app", () => {
  const onPhone = pairingFailureReason("link", CloseCode.UnknownDevice, true) ?? "";
  const elsewhere = pairingFailureReason("link", CloseCode.UnknownDevice, false) ?? "";
  expect(onPhone.startsWith(elsewhere)).toBe(true);
  expect(onPhone.length).toBeGreaterThan(elsewhere.length);
  expect(pairingFailureReason("code", CloseCode.UnknownDevice, true)).toBe(
    pairingFailureReason("code", CloseCode.UnknownDevice, false),
  );
});
