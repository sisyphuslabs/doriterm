import { useOverlayTransition } from "../transitions/overlay.ts";
import { Sidebar, type SidebarProps } from "./sidebar.tsx";

type DrawerProps = Omit<SidebarProps, "rail" | "onExpand" | "drawer"> & { readonly onClose: () => void };

/**
 * The medium tier's sidebar over the rail (DESIGN.md 6, Drawer): it slides in from the leading edge as its scrim fades
 * in, and leaves the same way back on the exit curve.
 */
export function SidebarDrawer({ onClose, ...sidebar }: DrawerProps) {
  const { scrim, surface, arrival } = useOverlayTransition("leading");
  return (
    <>
      <button
        ref={scrim}
        type="button"
        aria-label="Close sidebar"
        className={`${arrival} absolute inset-0 z-30 bg-black/30 [--arrive-from:none]`}
        onClick={onClose}
      />
      <div
        ref={surface}
        data-sidebar-drawer
        className={`${arrival} absolute top-(--safe-top) bottom-(--safe-bottom) left-(--safe-left) z-40 flex [--arrive-from:translateX(-100%)]`}
      >
        <Sidebar drawer {...sidebar} />
      </div>
    </>
  );
}
