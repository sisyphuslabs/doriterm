import { useOverlayTransition } from "../transitions/overlay.ts";
import { InspectorColumn } from "./inspector-column.tsx";
import type { Inspector } from "./use-inspector.ts";

export interface InspectorDrawerProps {
  readonly inspector: Inspector;
  readonly onClose: () => void;
}

/**
 * The medium tier's inspector over the panes (600-1023 px): slides in from the trailing edge as its scrim
 * fades in, keeping the terminal at full width and mutually exclusive with the left workspace drawer.
 */
export function InspectorDrawer({ inspector, onClose }: InspectorDrawerProps) {
  const { scrim, surface, arrival } = useOverlayTransition("trailing");
  return (
    <>
      <button
        ref={scrim}
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className={`${arrival} absolute inset-0 z-30 bg-black/30 [--arrive-from:none]`}
        onClick={onClose}
      />
      <div
        ref={surface}
        data-inspector-drawer
        className={`${arrival} absolute top-(--safe-top) right-(--safe-right) bottom-(--safe-bottom) z-40 flex w-[min(22rem,calc(100vw-var(--sidebar-rail-width)-1rem))] [--arrive-from:translateX(100%)]`}
      >
        <InspectorColumn inspector={inspector} drawer onClose={onClose} />
      </div>
    </>
  );
}
