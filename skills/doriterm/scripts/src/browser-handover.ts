// An agent gives its browser pane to the person, for a sign-in or a last press that pays or publishes, and is told when
// it is the agent's again. The hold says so (pane-hold.ts):
//   with the person   { kind: "human", handover: { id, by, reason, at, app?, cut? } }
//   given back        { kind: "agent", terminal: <by>, handover: { ..., returned } }
// A hold of kind "human" carries no grant, so the app closes every agent's connection to the page. The app writes `cut`
// once they are closed, and only then asks the person; `returned` is written when the person presses Give back. A hold
// given back carries no key: the agent connects again, with a new secret, before it sees the page.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { handedPages, handoverOf, refuseWithPerson } from "./handed-pages.ts";
import { rawOf, text, type Raw } from "./json.ts";
import {
  addressOf,
  checkBrowserPane,
  editHold,
  holdOf,
  isBrowserPane,
  partsOf,
  signerOf,
  watchPane,
  type PaneDeps,
  type PaneParts,
} from "./pane-hold.ts";

const CUT_MS = 10_000;
const WAIT_SECONDS = 180;
const REASON_LENGTH = 200;
// The person acts on this line: nothing in it may break it, hide in it or turn it around.
const UNFIT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

// The strip in the window names the agent by this: an address, so that no agent takes the name of a product or of the app.
const SIGNER = /^(?:t[1-9][0-9bcdfghjkmnpqrstvwxyz]*|pid-[1-9][0-9]*)$/;

const checkReason = (reason: string): string => {
  const said = reason.trim();
  if (said !== "" && said.length <= REASON_LENGTH && !UNFIT.test(said)) return said;
  throw new DoritermError(
    "usage",
    "the reason must be one line the person can act on",
    `say in 1 to ${REASON_LENGTH} characters what they should do, such as "Sign in to the registry"`,
  );
};

export type HandedOver = {
  readonly pane: string;
  /** Names this hand-over; keep it, and wait on it again after a restart. */
  readonly handover: string;
  readonly next: string;
};

export type Return = {
  readonly pane: string;
  /**
   * `returned`: the page is the agent's again. `cancelled`: the pane is gone and nothing was given back. `ended`:
   * this hand-over is over and something else came after it. `with_person`: the time ran out first.
   */
  readonly outcome: "returned" | "cancelled" | "ended" | "with_person";
  readonly next: string;
};

const NEXT: Readonly<Record<Return["outcome"], string>> = {
  returned: "dt.browser.connect(pane) drives it again; read the page anew, the person changed it",
  cancelled:
    "the page is gone and was not given back: no browser pane opens to an agent until the person presses Give back in the app",
  ended:
    "it was given back and used since, or its hold was removed: dt.panels.holds() says who has the pane",
  with_person:
    "the person still has the page: call waitForReturn again, nothing is lost in between",
};

/** Whether the app opens this pane to an agent again within `ms`: it says so itself, whatever the document says. */
export type Opens = (parts: PaneParts, ms: number) => Promise<boolean>;

/** `disconnect` ends this client's own connections to a pane. */
export const handoverApi = (
  deps: PaneDeps,
  { disconnect, opens }: { readonly disconnect: (parts: PaneParts) => void; readonly opens: Opens },
) => {
  const me = signerOf(deps);
  const give = async (parts: PaneParts, reason: string): Promise<string> => {
    let id = "";
    await editHold(deps.rpc, parts, (hold) => {
      const now = handoverOf(hold);
      // Asked again after a lost answer or a restart: the person is asked once.
      if (now !== undefined && !now.returned && now.by === me && now.reason === reason) {
        id = now.id;
        return null;
      }
      refuseWithPerson(addressOf(parts), hold);
      if (hold?.["kind"] !== "agent" || hold["terminal"] !== me) {
        const driver = hold?.["kind"] === "agent" ? String(hold["terminal"]) : "no agent";
        throw new DoritermError(
          "not_driving",
          `${addressOf(parts)} is driven by ${driver}, not by ${me}`,
          "only the agent that drives a page hands it over: dt.browser.connect(pane) first",
          "wrong_state",
        );
      }
      id = crypto.randomUUID();
      // Of several apps that show the pane, the one that served the agent has the page.
      const app = text(rawOf(hold["endpoint"]), "app");
      return {
        kind: "human",
        handover: { id, by: me, reason, at: Date.now(), ...(app === undefined ? {} : { app }) },
      };
    });
    return id;
  };
  return {
    /**
     * Gives the page to the person with a one-line reason; from then on no agent reads it or acts on it. Resolves once
     * a desktop app closed every connection and shows the reason; when none does, the page is not handed over.
     */
    handOver: async (
      pane: string,
      reason: string,
      options: { readonly answerMs?: number } = {},
    ): Promise<HandedOver> => {
      checkOptions(fail, "browser.handOver", options, ["answerMs"]);
      const said = checkReason(reason);
      if (!SIGNER.test(me)) {
        throw new DoritermError(
          "usage",
          `${me} is no terminal address, and the person is told who asks`,
          "run inside an hc terminal, or outside one without the caller option",
        );
      }
      const parts = partsOf(pane);
      await checkBrowserPane(deps.rpc, parts);
      const id = await give(parts, said);
      disconnect(parts);
      /** Whether an app shows it; false once something else is in its place, undefined while neither is known. */
      const shows = (hold: Raw | undefined): boolean | undefined => {
        const now = handoverOf(hold);
        if (now?.id !== id) return false;
        return now.cut || now.returned ? true : undefined;
      };
      let shown = await watchPane(deps, parts, {
        ms: options.answerMs ?? CUT_MS,
        at: async () => shows(await holdOf(deps.rpc, parts)),
      });
      // Without a window that has Give back nobody could end it. An app that answers at the last moment wins.
      if (shown === undefined) {
        await editHold(deps.rpc, parts, (hold) => {
          shown = shows(hold);
          return shown === undefined ? undefined : null;
        });
      }
      if (shown !== true) {
        throw new DoritermError(
          "not_shown",
          `no Doriterm desktop app showed the hand-over of ${addressOf(parts)}; the person was not asked`,
          "show the pane's tab in an up-to-date desktop app and hand over again, or tell the person yourself and stay off the page until they say they are done: nothing keeps agents from it",
          "unreachable",
        );
      }
      return {
        pane: addressOf(parts),
        handover: id,
        next: "dt.browser.waitForReturn(pane, { handover }) says when the person gives it back",
      };
    },
    /** Waits until the person gives the page back; a wait that was cut off can be made again. */
    waitForReturn: async (
      pane: string,
      options: { readonly handover?: string; readonly timeoutSeconds?: number } = {},
    ): Promise<Return> => {
      checkOptions(fail, "browser.waitForReturn", options, ["handover", "timeoutSeconds"]);
      const parts = partsOf(pane);
      let wanted = options.handover;
      const started = performance.now();
      const ms = (options.timeoutSeconds ?? WAIT_SECONDS) * 1000;
      const said = (outcome: Return["outcome"]): Return => ({
        pane: addressOf(parts),
        outcome,
        next: NEXT[outcome],
      });
      const outcome = await watchPane<Return["outcome"]>(deps, parts, {
        ms,
        at: async () => {
          const now = handoverOf(await holdOf(deps.rpc, parts));
          wanted ??= now?.id;
          if (wanted === undefined) {
            // This pane was only closed along with a page the person has in another one.
            return (await handedPages(deps.rpc, parts.on)).length === 0 ? "returned" : undefined;
          }
          if (now?.id === wanted && now.returned) return "returned";
          if (!(await isBrowserPane(deps.rpc, parts))) return "cancelled";
          return now?.id === wanted ? undefined : "ended";
        },
      });
      // The hold of a pane that is gone would stay in the document for good.
      if (outcome === "cancelled") {
        await editHold(deps.rpc, parts, (hold) =>
          handoverOf(hold)?.id === wanted ? undefined : null,
        );
      }
      if (outcome !== "returned" || wanted !== undefined) return said(outcome ?? "with_person");
      // The page the person has can be gone from the document while the app still keeps every pane closed.
      const left = ms - (performance.now() - started);
      return said((await opens(parts, left)) ? "returned" : "with_person");
    },
  };
};
