import { describe, expect, test } from "bun:test";
import { checkHybridReplySize, HYBRID_FIRST_BOUNDS, HybridKind } from "./hybrid-kinds.ts";
import { KEM_CIPHERTEXT_LENGTH, KEM_ID_LENGTH as CODE_KEM_ID, KEM_PUBLIC_LENGTH } from "./noise/kem.ts";
import { SUITE_RECORD_LENGTH, SUITE_RECORD_MAX as CODE_RECORD_MAX } from "./suite-record.ts";

const contract = await Bun.file(new URL("../../../docs/transport.md", import.meta.url)).text();
const section = contract.slice(contract.indexOf("### Post-quantum key exchange (v1.14)"));

const X25519 = 32;
const TAG = 16;
const MLKEM768_EK = 1184;
const MLKEM768_CT = 1088;
const LINE = 256;
const EARLY = 4096;
const KEM_ID = 16;
const SUITE_RECORD_MAX = 1536;
const sealed = (bytes: number): number => bytes + TAG;

function suiteRecordFields(): readonly (readonly [string, number])[] {
  const table = section.slice(section.indexOf("| field"), section.indexOf("That is"));
  return table
    .split("\n")
    .slice(2)
    .filter((row) => row.startsWith("|"))
    .map((row) => {
      const [name = "", bytes = ""] = row
        .split("|")
        .slice(1, 3)
        .map((cell) => cell.trim());
      return [name, Number(bytes)] as const;
    });
}

describe("transport contract v1.14, post-quantum key exchange", () => {
  test("the suite record has no previous ML-KEM key and fits under SUITE_RECORD_MAX", () => {
    const fields = suiteRecordFields();
    expect(fields.map(([name]) => name)).not.toContain("kemPrevious");
    const total = fields.reduce((sum, [, bytes]) => sum + bytes, 0);
    expect(total).toBe(1 + 26 + 32 + 8 + 8 + 8 + 1 + 1 + KEM_ID + MLKEM768_EK + 64);
    expect(total).toBeLessThanOrEqual(SUITE_RECORD_MAX);
    expect(section).toContain(`\`SUITE_RECORD_MAX\` = ${SUITE_RECORD_MAX} bytes`);
    expect(section).toContain(`That is ${total} bytes.`);
  });

  test("the stated message bounds follow from the token order", () => {
    const s = sealed(X25519);
    const e1 = sealed(MLKEM768_EK);
    const kemCt = sealed(MLKEM768_CT);
    const lineOnly = sealed(LINE);
    const first05 = 1 + KEM_ID + X25519 + kemCt + e1 + s + sealed(LINE + EARLY);
    const first08 = 1 + X25519 + e1 + s + lineOnly;
    const first06 = first08 + 16 + 32;
    const reply = X25519 + kemCt + sealed(LINE + SUITE_RECORD_MAX);
    const classicReply = X25519 + lineOnly;
    expect(section).toContain(
      `at most ${first05} bytes for kind \`0x05\`, ${first06} for \`0x06\`, ${first08} for \`0x07\` and ${first08} for \`0x08\``,
    );
    expect(section).toContain(
      `at most ${reply} bytes for \`0x05\`, \`0x07\` and \`0x08\` (${reply + 32} for \`0x06\`)`,
    );
    expect(section).toContain(
      `at most ${classicReply + SUITE_RECORD_MAX} bytes (${classicReply + 32 + SUITE_RECORD_MAX} for \`0x02\`)`,
    );
  });

  test("the code's constants are the contract's", () => {
    expect([KEM_PUBLIC_LENGTH, KEM_CIPHERTEXT_LENGTH, CODE_KEM_ID, CODE_RECORD_MAX]).toEqual([
      MLKEM768_EK,
      MLKEM768_CT,
      KEM_ID,
      SUITE_RECORD_MAX,
    ]);
    expect(SUITE_RECORD_LENGTH).toBe(suiteRecordFields().reduce((sum, [, bytes]) => sum + bytes, 0));
    const maxima = Object.values(HybridKind).map((kind) => HYBRID_FIRST_BOUNDS[kind][1]);
    expect(section).toContain(
      `at most ${maxima[0]} bytes for kind \`0x05\`, ${maxima[1]} for \`0x06\`, ${maxima[2]} for \`0x07\` and ${maxima[3]} for \`0x08\``,
    );
    const reply = 32 + 1104 + 16 + LINE + SUITE_RECORD_MAX;
    expect(() => checkHybridReplySize(HybridKind.SessionPq, new Uint8Array(reply))).not.toThrow();
    expect(() => checkHybridReplySize(HybridKind.SessionPq, new Uint8Array(reply + 1))).toThrow();
  });
});
