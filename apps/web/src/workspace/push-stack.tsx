import { PeekContext } from "../transitions/peek-back.ts";
import { MOTION } from "@doriface/ui";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { LeaveCommit, useLeaveCommit } from "../transitions/leave-motion.ts";
import { PARALLAX_X } from "../transitions/push-motion.ts";
import { DIALOG, type PhoneScreen, motionReady, useLayers } from "./phone-layers.ts";

const BASE: PhoneScreen = { key: "base", node: null, back: null, pushed: false };
const SHEET: PhoneScreen = { key: "sheet", node: null, back: BASE, pushed: true };

/** A route retains the base after the push. The same layer controller owns cover, pop and interactive Back. */
export function RouteStack({
  compact,
  sheet,
  dialog,
  children,
}: {
  readonly compact: boolean;
  readonly sheet: ReactNode;
  readonly dialog: boolean;
  readonly children: ReactNode;
}) {
  const pending = useLeaveCommit();
  const { shown, elements, peek, base } = useLayers(sheet ? SHEET : dialog ? DIALOG : BASE, true);
  const layer = shown.find((item) => item.key === BASE.key);
  const sunk = sheet && layer !== undefined;
  const covered = Boolean(sheet) || dialog;
  const visibleCompact = covered ? null : compact;
  const previousCompact = useRef(visibleCompact);
  useLayoutEffect(() => {
    const previous = previousCompact.current;
    previousCompact.current = visibleCompact;
    if (previous === null || visibleCompact === null || previous === visibleCompact || !base.current || !motionReady())
      return;
    // The tier commits once at settle. Only fade the new shell so the grid keeps its final bounds.
    const landing = base.current.animate([{ opacity: 0.94 }, { opacity: 1 }], {
      ...MOTION.settle,
      id: "workspace-settle",
    });
    return () => landing.cancel();
  }, [base, visibleCompact]);
  return (
    <>
      {sheet ? (
        <LeaveCommit value={pending}>
          <PeekContext value={peek}>{sheet}</PeekContext>
        </LeaveCommit>
      ) : null}
      <div data-workspace className="contents" inert={covered} aria-hidden={covered || undefined}>
        <div
          ref={(element) => {
            base.current = element;
            if (!layer) return;
            if (element) elements.current.set(layer.id, element);
            else elements.current.delete(layer.id);
          }}
          className={sunk ? "relative -z-1" : sheet ? "invisible [&_*]:invisible!" : undefined}
        >
          {children}
        </div>
      </div>
    </>
  );
}

export function PushStack({ screen }: { readonly screen: PhoneScreen }) {
  const { shown, elements, peek } = useLayers(screen);
  // Every layer has one box in one grid cell in stack order (#3180): no copy, no inert restyle; a cover blocks input.
  return (
    <PeekContext value={peek}>
      <div data-push-stack className="grid overflow-clip">
        {shown.map((layer) => (
          <div
            key={layer.id}
            ref={(element) => {
              if (element === null) elements.current.delete(layer.id);
              else elements.current.set(layer.id, element);
            }}
            data-push-layer={layer.role}
            className="relative col-start-1 row-start-1 min-w-0"
            style={layer.role === "peek" ? { transform: PARALLAX_X } : undefined}
            aria-hidden={layer.role === "current" ? undefined : true}
            onFocusCapture={
              layer.role === "current"
                ? undefined
                : (event) => {
                    if (event.target instanceof HTMLElement) event.target.blur();
                  }
            }
          >
            {layer.node}
            {layer.role === "current" ? null : <div data-layer-cover className="absolute inset-0 z-[2147483647]" />}
          </div>
        ))}
      </div>
    </PeekContext>
  );
}
