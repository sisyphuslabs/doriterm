import { base64urlEncode, parsePairingLink } from "@doriface/crypto";
import { bridgeMethod } from "./bridge.ts";

/** The computer an invite has to come from, mirrored from apps/desktop/src/shared/mesh-join.ts. */
export interface InvitingHost {
  readonly hostId: string;
  readonly hostKey: string;
}

/** Whether `link` is `host`'s own invite, by its id and the key this page's session with it was opened with. */
export function invitedBy(link: string, host: InvitingHost): boolean {
  try {
    const { hostId, noiseStaticPub } = parsePairingLink(link);
    return host.hostId === hostId && host.hostKey === base64urlEncode(noiseStaticPub);
  } catch {
    // Not an invite at all.
    return false;
  }
}

/** What joining this computer's host did (#3416), mirrored from apps/desktop/src/shared/mesh-join.ts. */
export type MeshJoinAnswer =
  | {
      readonly joined: { readonly meshId: string };
      /** This computer was in that mesh already; nothing changed. */
      readonly already?: true;
      /** The host's own command that leaves that mesh, when it sent one; older hosts send none. */
      readonly leave?: string;
    }
  | {
      readonly refused: "invalid" | "gesture" | "other-host" | "failed";
      readonly reason?: string;
      readonly leave?: string;
    };

const answerOf = (value: unknown): MeshJoinAnswer => {
  const field = (key: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  const joined = field("joined");
  const meshId = typeof joined === "object" && joined !== null ? Reflect.get(joined, "meshId") : undefined;
  if (typeof meshId === "string") {
    const already = field("already") === true;
    const leave = field("leave");
    return {
      joined: { meshId },
      ...(already ? { already: true } : {}),
      ...(typeof leave === "string" ? { leave } : {}),
    };
  }
  const refused = field("refused");
  const reason = field("reason");
  const leave = field("leave");
  if (refused === "invalid" || refused === "gesture" || refused === "other-host") return { refused };
  return {
    refused: "failed",
    reason: typeof reason === "string" ? reason : "the desktop app returned no answer",
    ...(typeof leave === "string" ? { leave } : {}),
  };
};

/** `show` hears the six digits to type on the inviting computer, when it asks for them. */
export type DesktopMeshJoin = (
  link: string,
  from?: InvitingHost,
  show?: (digits: string) => void,
) => Promise<MeshJoinAnswer>;

/**
 * Join this computer: the desktop app's own host joins the invite's mesh as a machine, so the mesh reaches its
 * terminals (#3416); it takes its core's name in the mesh, as `install.sh` does. `from` is the computer the invite has to
 * come from, for one the person did not give. Null outside the desktop app or in a shell that predates it.
 */
export function desktopMeshJoin(scope: object = globalThis): DesktopMeshJoin | null {
  const join = bridgeMethod("meshJoin", scope);
  if (join === null) return null;
  const onDigits = bridgeMethod("onMeshJoinDigits", scope);
  return async (link, from, show) => {
    const stop = onDigits?.((digits: unknown) => {
      if (typeof digits === "string") show?.(digits);
    });
    try {
      return answerOf(await (from === undefined ? join(link) : join(link, undefined, from)));
    } finally {
      if (typeof stop === "function") stop();
    }
  };
}

/** Said when the invite is not from the computer this app is connected to: nothing was installed or joined. */
export const OTHER_HOST =
  "This invite is not from the computer you are connected to. Nothing was changed. Close this dialog and open it again.";

/** Words for a refusal; null when this computer joined. `again` names the button that is really under the card. */
export function meshJoinProblem(answer: MeshJoinAnswer, again = "Join this computer"): string | null {
  if (!("refused" in answer)) return null;
  if (answer.refused === "gesture") return `Click ${again} again.`;
  if (answer.refused === "invalid") return "This invite does not add a computer. Ask for one from the Computer tab.";
  if (answer.refused === "other-host") return OTHER_HOST;
  return answer.reason ?? "This computer's host could not join.";
}

/** What joining this computer does beside the machines already listed, said on both screens that offer it (#5262). */
export const ADDS_THIS_COMPUTER =
  "Doriterm adds it beside your other machines, and installs herdr-core, which runs your terminals, if it is missing.";

/**
 * Whether the leave-mesh sentence names PowerShell: the desktop shell's own `platform` when the bridge gave one, else a
 * leave command starting with PowerShell's call operator `& ` when there is no platform to read.
 */
export function leaveInPowerShell(leave: string | undefined, scope: object = globalThis): boolean {
  const bridge: unknown = Reflect.get(scope, "doriface");
  const platform: unknown = typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "platform") : undefined;
  if (typeof platform === "string") return platform === "win32";
  return leave !== undefined && leave.startsWith("& ");
}
