const LATIN_LETTER = /^\p{Script=Latin}$/u;

/**
 * Logical `c` first so non-QWERTY Latin layouts (Dvorak, Colemak) follow their own C key without treating another
 * letter on physical `KeyC` as copy; fall back to physical `KeyC` only when `event.key` is not a Latin letter
 * (Korean `"ㅊ"`, `"Process"`, `"Unidentified"`, Cyrillic, etc.).
 */
export function isCopyKey(event: Pick<KeyboardEvent, "key" | "code">): boolean {
  if (event.key.toLowerCase() === "c") return true;
  return !LATIN_LETTER.test(event.key) && event.code === "KeyC";
}
