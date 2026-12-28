/** Marks that read as a quotation mark. */
const QUOTES =
  /["\u00AB\u00BB\u02BA\u02EE\u05F4\u201C-\u201F\u2033\u2036\u2039\u203A\u275B-\u275E\u2E42\u301D-\u301F\uFF02]/gu;
/** Marks stacked on one letter beyond four: Tibetan and pointed Hebrew need more than two. */
const STACK = /(\p{M}{4})\p{M}+/gu;
/** What a pairing refuses in a name; a document may still hold it: control, format, direction and line-end characters. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** As long as a pairing lets a name be. */
const LONGEST = 64;

/**
 * A name an assistant or a device chose freely, as our own quoted words may hold it: it cannot end the quotation, and its
 * marks cannot spill over the lines around it, nothing in it is unseen or turns the text around, and it ends. For display only; the host and the device list keep the name as it is.
 */
export function shownName(name: string): string {
  const clean = name.normalize("NFC").replaceAll(UNSEEN, "").replaceAll(QUOTES, "'").replaceAll(STACK, "$1");
  const letters = [...clean];
  return letters.length <= LONGEST ? clean : `${letters.slice(0, LONGEST - 1).join("")}…`;
}
