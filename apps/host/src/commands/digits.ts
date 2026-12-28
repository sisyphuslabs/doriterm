import { HostRefused, requestControl } from "../control.ts";

/**
 * This terminal's lines, one reader for all questions: with a new one for each, a line typed right after a question appears
 * is lost.
 */
let lines: AsyncIterator<string> | undefined;

/** The next line the person at this terminal types; empty when there is none. */
export async function typed(question: string, out: (text: string) => void): Promise<string> {
  lines ??= console[Symbol.asyncIterator]();
  out(`${question} `);
  const { value, done } = await lines.next();
  return done === true ? "" : value.trim();
}

/**
 * Asks for the six digits the joining side shows and sends the host what the person types, until it matches, is empty, or the
 * host ended the request; whether the request was let in.
 */
export async function typeDigits(stateDir: string, nonce: string, out: (text: string) => void): Promise<boolean> {
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one try after another
      const code = await typed("Digits:", out);
      try {
        // oxlint-disable-next-line no-await-in-loop -- as above
        const decided = await requestControl(stateDir, { op: "mesh-approve", nonce, approve: code !== "", code });
        if (Object(decided).decided !== true)
          throw new Error("the request ended before the answer: it expired, left or was answered elsewhere");
        return code !== "";
      } catch (error) {
        if (!(error instanceof HostRefused)) throw error;
        out(`${error.message}\n`);
        if (error.message.includes("the request ended")) return false;
      }
    }
  } finally {
    // An open reader would keep the command from ending.
    await lines?.return?.();
    lines = undefined;
  }
}

/** What stands above the question, on every kind of request. */
export const typeWhat = (shows: string): string =>
  `Type the six digits ${shows} now. If it shows none, or says the link was used, this request is not from it: press Enter to refuse.\n` +
  "Type them yourself, not an assistant.\n";
