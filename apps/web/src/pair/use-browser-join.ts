import { keepStorage } from "../storage/keep-storage.ts";
import { base64urlEncode, closeCodeOf, PAIRING_TTL_MS } from "@doriface/crypto";
import { JOINER_EXPECTS, MeshLines } from "@doriface/mesh/join";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { loadBrowserIdentity } from "../mesh/identity.ts";
import { connectionStore } from "../connection/store.ts";
import { abandonJoin, beginJoin } from "../mesh/join-claim.ts";
import { prepareMembership, selectMembership } from "../mesh/membership-state.ts";
import { DEFAULT_SLOT, slotKeys } from "../mesh/identity-slots.ts";
import { deviceStore } from "../storage/idb.ts";
import { BrowserJoin } from "../mesh/join-state.ts";
import type { PairingOffer } from "./fragment.ts";
import { JOIN_ANCHOR_KEY, loadJoinAnchor, type BrowserJoinAnchor } from "./join-anchor.ts";
import { DeviceCodeOffer, openBrowserJoin, openBrowserResume, refuseEarly } from "../mesh/join.ts";
import { guideStore } from "./first-run-guide.ts";
import { trackMeshAction } from "../telemetry/runtime.ts";
import { meshOutcomeFromCloseCode } from "../telemetry/event-mapping.ts";

const subscribeEmpty = () => () => undefined;
const empty = () => undefined;

/** Owns sockets across UI renders. A reload resumes an anchor; it never repeats a card on a spent invitation. */
export function useBrowserJoin() {
  const [flow, setFlow] = useState<BrowserJoin>();
  const [failure, setFailure] = useState<string>();
  const [device, setDevice] = useState<PairingOffer>();
  const [busy, setBusy] = useState(false);
  const [inviter, setInviter] = useState("the inviting machine");
  const active = useRef<BrowserJoin | undefined>(undefined);
  const generation = useRef(0);
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const state = useSyncExternalStore(flow?.subscribe ?? subscribeEmpty, flow?.snapshot ?? empty);
  const execute = useCallback(
    async (offer: PairingOffer | undefined, name: string, resume?: BrowserJoinAnchor): Promise<void> => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setFailure(undefined);
      const run = ++generation.current;
      // A mesh this browser already holds keeps its keys; a join adds the next mesh on keys of its own, claimed for
      // this join before any key exists, so two joins at once never share one (#2861, review of #2890).
      let join: Awaited<ReturnType<typeof beginJoin>> | undefined;
      try {
        join = await beginJoin(
          resume === undefined ? undefined : { slot: resume.keySlot ?? DEFAULT_SLOT, generation: resume.generation },
        );
        const { slot } = join.enrollment;
        const bundle = await prepareMembership(slot);
        bundle.enrolledBy(join.enrollment);
        if (offer !== undefined) await refuseEarly(offer, bundle);
        const identity = await loadBrowserIdentity(slotKeys(deviceStore, slot));
        const inviterName =
          resume?.inviterName ??
          connectionStore.entries().find((entry) => entry.target.hostId === offer?.hostId)?.target.hostName ??
          "the inviting machine";
        setInviter(inviterName);
        const session =
          resume !== undefined
            ? await openBrowserResume(resume, identity)
            : offer !== undefined
              ? await openBrowserJoin(offer, identity, name)
              : undefined;
        if (session === undefined) return;
        if (run !== generation.current) {
          session.close();
          return;
        }
        const controller = new BrowserJoin(deviceStore, identity, bundle);
        active.current = controller;
        setFlow(controller);
        if (offer === undefined && resume === undefined) return;
        const context = resume ?? {
          name,
          relayUrl: offer?.relayUrl ?? connectionStore.settings.relayUrl,
          inviterName,
          dialed: { hostId: offer?.hostId ?? "", noisePub: base64urlEncode(offer?.noiseStaticPub ?? new Uint8Array()) },
          expiresAt: Date.now() + PAIRING_TTL_MS,
        };
        await deviceStore.put("mesh.browser-name", context.name);
        void keepStorage().catch(() => undefined);
        await controller.run(
          { lines: new MeshLines(session, JOINER_EXPECTS), handshakeHash: session.handshakeHash },
          {
            ...context,
            ...(resume === undefined ? {} : { resume }),
          },
        );
        if (controller.snapshot().phase === "refused") {
          trackMeshAction("join", "refused");
          await abandonJoin(join.enrollment);
        }
        if (controller.snapshot().phase === "joined") {
          trackMeshAction("join", "success");
          await selectMembership(slot);
          guideStore.start();
          connectionStore.edit({ relayUrl: context.relayUrl });
          connectionStore.start();
          window.location.assign("/settings#machines");
        }
      } catch (error) {
        if (error instanceof DeviceCodeOffer) {
          if (join !== undefined) await abandonJoin(join.enrollment);
          if (run === generation.current) setDevice(error.offer);
          return;
        }
        const closeCode = error instanceof Error ? closeCodeOf(error) : undefined;
        trackMeshAction("join", meshOutcomeFromCloseCode(closeCode));
        const refused = resume !== undefined && closeCode === 4401;
        if (refused) await deviceStore.put(JOIN_ANCHOR_KEY, null);
        // A resume that failed in transit still needs its keys; a fresh join that never started a ceremony does not.
        if (join !== undefined && (resume === undefined || refused)) await abandonJoin(join.enrollment);
        if (run === generation.current)
          setFailure(refused ? "Ask for a new invite" : error instanceof Error ? error.message : String(error));
      } finally {
        join?.end();
        if (run === generation.current) {
          running.current = false;
          setBusy(false);
        }
      }
    },
    [],
  );
  const resume = useCallback(async (): Promise<void> => {
    try {
      const anchor = await loadJoinAnchor();
      if (anchor !== undefined) await execute(undefined, anchor.name, anchor);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  }, [execute]);
  useEffect(() => {
    void resume();
    const wake = () => {
      if (document.visibilityState === "visible" && !running.current) void resume();
    };
    addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      generation.current += 1;
      running.current = false;
      active.current?.stop();
      clearTimeout(timer.current);
      removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [resume]);
  useEffect(() => {
    if (state?.phase !== "interrupted" || busy) return;
    timer.current = setTimeout(() => {
      if (document.visibilityState === "visible") void resume();
    }, 1_000);
    return () => clearTimeout(timer.current);
  }, [state, busy, resume]);
  return {
    state,
    failure,
    device,
    busy,
    inviter,
    start: execute,
    answer: (matches: boolean) => flow?.answer(matches),
    resume,
  };
}
