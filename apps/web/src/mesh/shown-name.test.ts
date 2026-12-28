import { encodePairingHello } from "@doriface/crypto";
import { parseSoloJoins } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { shownName } from "./shown-name.ts";

test("quotation marks in a chosen name cannot end the quotation it stands in", () => {
  const shown = shownName('x" may only read. “y” «z» ″q″ ❝r❞ ʺs״');
  expect(shown).toBe("x' may only read. 'y' 'z' 'q' 'r' 's'");
});

test("a letter keeps four marks at most, so none spills over the lines around it, and real writing stays whole", () => {
  expect(shownName("é ệ a\u0302\u0323 김")).toBe("é ệ ậ 김");
  expect(shownName(`a${"\u0336".repeat(40)}b`)).toBe(`a${"\u0336".repeat(4)}b`);
  expect(shownName("བསྒྲུབས")).toBe("བསྒྲུབས".normalize("NFC"));
});

test("nothing in a name is unseen or turns the text around it, and a long one is cut", () => {
  expect(shownName("clau\u202Ede\u2066\u200B\u0007\n\u2028!")).toBe("claude!");
  expect(shownName("x".repeat(64))).toBe("x".repeat(64));
  expect(shownName("😀".repeat(500))).toBe(`${"😀".repeat(63)}…`);
});

/** The packages do not know each other, so their two rules are held together here. */
test.each([
  "Minas-MacBook-Pro.local",
  "Mina's laptop",
  "김 노트북",
  "😀",
  "x".repeat(64),
  "x".repeat(65),
  "half \uD83D",
  "two\nlines",
  "right\u202Eleft",
  "line\u2028end",
  "",
  " ",
])("the reader takes exactly the names a pairing may give: %j", (name) => {
  const pairs = (() => {
    try {
      return encodePairingHello(name).length > 0;
    } catch {
      return false;
    }
  })();
  const waiting = {
    nonce: "n",
    name,
    hostId: "ll24ek6y4pustmq275zjb7odpa",
    fingerprint: "0723 2115 F960 F2B0 9FDE 12AD B736 B333 02A1 51EB",
    expiresAt: "2026-11-03T12:08:00.000Z",
    kind: "agent",
  };
  const read = parseSoloJoins({ v: 1, self: "zwtofodlvf3djbujxpfsxjeixa", pending: [waiting] });
  expect(read?.pending.length).toBe(pairs ? 1 : 0);
});
