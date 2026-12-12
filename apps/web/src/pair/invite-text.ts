/** Where an invite's fragment ends inside pasted text: a space, a quote or an angle bracket (shell and chat wrapping). */
const FRAGMENT_END = /[\s'"<>`]/;

/** Zero-width characters a chat or an editor can weave into copied text, as one alternation (a class would join them). */
const ZERO_WIDTH = /\u{200B}|\u{200C}|\u{200D}|\u{2060}|\u{FEFF}/gu;

/** The HTML entities a chat app writes into a link it carries as text, decoded in a single pass (#3253). */
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const ENTITY = /&(amp|lt|gt|quot|#39);/g;

/**
 * A pasted invite as its host printed it, not as the chat carrying it left it (#3253): trimmed, without zero-width
 * characters, its HTML entities decoded, one pair of angle brackets around it stripped with the label behind its
 * pipe dropped, and a leading `mailto:` removed. Every step is a no-op on a clean link or a typed code, and nothing
 * about the secret is guessed back: a link a chat damaged anyway still fails its own checks in the parser.
 */
function normalizePaste(text: string): string {
  let candidate = text.trim().replace(ZERO_WIDTH, "");
  candidate = candidate.replace(ENTITY, (match, name: string) => ENTITIES[name] ?? match);
  if (candidate.toLowerCase().startsWith("mailto:")) candidate = candidate.slice("mailto:".length);
  if (candidate.startsWith("<") && candidate.endsWith(">")) candidate = candidate.slice(1, -1).trim();
  const fragment = candidate.indexOf("#");
  if (fragment !== -1) {
    const label = candidate.indexOf("|", fragment);
    if (label !== -1) candidate = candidate.slice(0, label).trim();
  }
  return candidate;
}

/**
 * The invite inside `text`, as the field should read it: the `#…` fragment cut at the first character that wraps it,
 * or the text itself when it has no fragment (a typed code). A person pastes whatever they were given: the bare link,
 * the whole install line `curl … | DORIFACE_JOIN='<doriface://pair#…&m=1>' sh`, whose trailing `>' sh` read as part of
 * the last parameter turned a mesh invite (`m=1`) into a device pairing the host refused (#2795), or a link a chat
 * app carried as text, whose formatting `normalizePaste` takes back out before the fragment is read (#3253).
 */
export function inviteIn(text: string): string {
  const pasted = normalizePaste(text);
  const hash = pasted.indexOf("#");
  if (hash === -1) return pasted.trim();
  const rest = pasted.slice(hash);
  const end = rest.search(FRAGMENT_END);
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * Added to "used already" on an iPhone or iPad Home Screen app: tapping an invite there opens it in Safari, whose storage is
 * separate, so Safari pairs and spends it and pasting the same invite here is refused (Q, 2026-11-27).
 */
export function usedInSafariHint(installedOnIos: boolean): string {
  return installedOnIos
    ? " On iPhone and iPad, tapping an invite opens it in Safari and uses it there: ask for a new code and type it into this app."
    : "";
}

/** What the field says when the pasted invite is this app's own offer for another machine (#2795). */
export const OWN_INVITE =
  "This is this app's invite for adding another machine. Run the whole line in that machine's terminal; pasting it here would use up the invite.";

/**
 * Whether `hostId` (the invite's host) is one this app already reaches: its selected host or a member of its roster. Such an
 * invite is the one the app itself shows for adding another machine, and redeeming it here would spend it (#2795).
 */
export function isOwnInvite(
  hostId: string,
  known: { readonly hostId: string; readonly members: readonly { readonly hostId: string }[] },
): boolean {
  return hostId !== "" && (known.hostId === hostId || known.members.some((member) => member.hostId === hostId));
}
