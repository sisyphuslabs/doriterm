import { printable } from "../commands/devices.ts";

/** What the system's own log keeps of somebody who came in: when, the name it gave itself and its key's fingerprint. */
export interface JoinMark {
  /** ISO 8601, as this host's own record has it. */
  readonly at: string;
  readonly name: string;
  readonly fingerprint: string;
}

/** The name each platform files the entries under, and how each entry starts. */
export const JOIN_TAG = "doriterm-join";
const MAX_NAME = 64;
const LINE = /doriterm-join v1 host=(\S+) at=(\S+) key=([0-9A-F]{40}) name=("(?:[^"\\]|\\.)*")/;
/** What would let somebody in if it were read: a link, or a word as long as a link's secret or a token. */
const SECRET = /pair#|[A-Za-z0-9_-]{32,}/;

const nameOf = (name: string): string => (SECRET.test(name) ? "(not shown)" : printable(name).slice(0, MAX_NAME));

/** One line, built from nothing but the mark and this host's own id, which tells two hosts of one user apart. */
export const markLine = (hostId: string, { at, name, fingerprint }: JoinMark): string =>
  `doriterm-join v1 host=${hostId} at=${at} key=${fingerprint.replaceAll(" ", "")} name=${JSON.stringify(nameOf(name))}`;

/** The mark in `text` when it is one of `hostId`'s. */
export function markIn(hostId: string, text: string): JoinMark | undefined {
  const [, host, at = "", key = "", name = '""'] = LINE.exec(text) ?? [];
  if (host !== hostId || Number.isNaN(Date.parse(at))) return undefined;
  return { at, name: JSON.parse(name), fingerprint: key.replace(/(.{4})(?=.)/g, "$1 ") };
}
