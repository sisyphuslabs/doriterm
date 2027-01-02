const KEY_SYMBOLS: Readonly<Record<string, string>> = {
  ctrl: "⌃",
  control: "⌃",
  alt: "⌥",
  option: "⌥",
  opt: "⌥",
  shift: "⇧",
  cmd: "⌘",
  command: "⌘",
  meta: "⌘",
  super: "⌘",
  enter: "⏎",
  return: "⏎",
  backspace: "⌫",
  delete: "⌦",
  del: "⌦",
  escape: "⎋",
  esc: "⎋",
  tab: "⇥",
  space: "Space",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

const MODIFIER_RANK: Readonly<Record<string, number>> = {
  ctrl: 0,
  control: 0,
  alt: 1,
  option: 1,
  opt: 1,
  shift: 2,
  cmd: 3,
  command: 3,
  meta: 3,
  super: 3,
};

function keyParts(keys: unknown): string[] {
  if (typeof keys === "string") {
    if (keys === "") return [];
    return keys
      .split("+")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  const raw: readonly unknown[] = Array.isArray(keys) ? keys : [];
  return raw
    .filter((key): key is string => typeof key === "string")
    .map((key) => key.trim())
    .filter((key) => key !== "");
}

export function keyChordLabel(keys: unknown): string | undefined {
  const parts = keyParts(keys);
  if (parts.length === 0) return undefined;
  const named = parts.map((part) => {
    const lower = part.toLowerCase();
    return { lower, text: KEY_SYMBOLS[lower] ?? (part.length === 1 ? part.toUpperCase() : part) };
  });
  const modifiers = named
    .filter((part) => MODIFIER_RANK[part.lower] !== undefined)
    .toSorted((first, second) => (MODIFIER_RANK[first.lower] ?? 0) - (MODIFIER_RANK[second.lower] ?? 0));
  const rest = named.filter((part) => MODIFIER_RANK[part.lower] === undefined);
  return [...modifiers, ...rest].map((part) => part.text).join("");
}
