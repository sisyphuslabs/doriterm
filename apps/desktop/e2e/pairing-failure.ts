import type { Page } from "@playwright/test";

/** Bound and scrub the browser's first exception and the boundary's Copy details text.
 * A URL in an exception or stack frame can still carry the pairing fragment. */
export function pairingDetails(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.startsWith("Browser:"))
    .slice(0, 16)
    .map((line) =>
      line
        .replace(/[?#][^\s"')]+/g, "<redacted>")
        .replace(/(?:[A-Za-z0-9_-]{32,})/g, "<redacted>")
        .replace(/\/(?:Users|home)\/[^/\s]+/g, "~")
        .slice(0, 350),
    )
    .join("\n");
}

/** Watch through the key check, consent dialog and the final pairing answer. */
export async function watchPairingFailure(
  page: Page,
  inviteClosedAt: () => number | undefined,
  attach: (text: string) => Promise<void>,
  pair: () => Promise<void>,
): Promise<void> {
  let first: string | undefined;
  page.on("pageerror", (error) => {
    first ??= `${new Date().toISOString()} ${pairingDetails(error.stack ?? error.message)}`;
  });
  const crash = page.getByRole("heading", { name: "Doriterm stopped drawing", exact: true });
  // Read in the page, not through a locator: a second locator wait beside the test's own steps meets the consent dialog's
  // handler at the same moment, and the step that lost was not looked at again until its limit (#3603).
  const crashed = page.waitForFunction(
    () => [...document.querySelectorAll("h1, h2, h3")].some((it) => it.textContent === "Doriterm stopped drawing"),
    undefined,
    { timeout: 0 },
  );
  const failure = crashed.then(async () => {
    const at = new Date().toISOString();
    // The details element can be collapsed. Read the same text as Copy details without using the system clipboard.
    const details = await page.getByRole("alert").locator("details pre").allTextContents();
    const closed = inviteClosedAt();
    const evidence = [
      `Boundary observed: ${at}`,
      `Invite close 4401 observed: ${closed === undefined ? "not yet" : new Date(closed).toISOString()}`,
      `First page error: ${first ?? "none observed"}`,
      pairingDetails(details.join("\n")),
    ].join("\n");
    await attach(evidence);
    throw new Error("Doriterm stopped drawing during pairing. See the pairing-crash attachment.");
  });
  try {
    await Promise.race([failure, pair()]);
  } catch (cause) {
    // The ordinary refusal alert can be observed in the same task as the crash heading.
    if (await crash.isVisible()) await failure;
    throw cause;
  }
}
