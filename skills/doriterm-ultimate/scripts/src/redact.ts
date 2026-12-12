import { coreError, DoritermError } from "./errors.ts";

const MASK = "<link>";
// A value shorter than this is not a secret and would mask ordinary words.
const MIN_PART = 8;

const forms = (value: string): readonly string[] => [
  value,
  JSON.stringify(value).slice(1, -1),
  encodeURIComponent(value),
];

// What must never be echoed: the whole link, its fragment, and the pairing secret (`p`). The
// other fields (host id, public keys, relay) are public and stay readable in an error.
const secretsOf = (given: string): readonly string[] => {
  const link = given.trim().replace(/^["']+|["']+$/g, "");
  const at = link.indexOf("#");
  if (at < 0) return [link];
  const fragment = link.slice(at + 1);
  return [link, fragment, new URLSearchParams(fragment).get("p") ?? ""];
};

/** Masks a join link, its fragment and its pairing secret, in every form a message can echo them. */
export const redactor = (link: string): ((message: string) => string) => {
  const needles = secretsOf(link)
    .flatMap(forms)
    .filter((needle) => needle.length >= MIN_PART)
    .toSorted((a, b) => b.length - a.length);
  return (message) => needles.reduce((said, needle) => said.split(needle).join(MASK), message);
};

/** The same error under the same kind, with the link masked in its message and hint. */
export const redactError = (error: unknown, redact: (message: string) => string): unknown => {
  if (error instanceof DoritermError)
    return coreError(
      error.code,
      redact(error.message),
      error.hint === undefined ? undefined : redact(error.hint),
    );
  if (error instanceof Error) return new Error(redact(error.message));
  return error;
};
