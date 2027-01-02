import { useEffect } from "react";
import { type PhoneRoute, phoneHref } from "../layout/phone-route.ts";
import { hasLaunchNotice, hasPendingNotice, useLaunchTapPending } from "../push/notice-open.ts";
import { keepsPlace, loadPhonePlace, placeStart, savePhonePlace } from "./phone-place.ts";

/**
 * Whether this page has decided where a cold start on the bare list goes (the remembered place, or nowhere), and the
 * address it sent the phone to: the place is kept again only once the route has reached it.
 */
let placeDecided = false;

let restoring: string | null = null;

let saved: string | null = null;

/**
 * A cold start on the bare list (the home screen's icon) picks up where the phone was; an address that names a place, a
 * tapped notice, or a page that has already moved, wins. From then on every place the list route reaches is kept.
 */
export function usePhonePlace({
  go,
  core,
  landedHere,
  listed,
  narrow,
  path,
  place,
}: {
  readonly go: (next: PhoneRoute, replace: boolean) => void;
  readonly core: string | undefined;
  /** Whether the entry in view is the one this page loaded on. */
  readonly landedHere: boolean;
  readonly listed: PhoneRoute;
  readonly narrow: boolean;
  readonly path: string;
  /** The address of `listed`, without the switch sheet. */
  readonly place: string;
}): void {
  const launchPending = useLaunchTapPending();
  useEffect(() => {
    if (!narrow || path !== "/") return;
    if (!placeDecided) {
      const remembered = loadPhonePlace(core ?? "");
      const start = placeStart({
        atBareList: place === "/",
        landedHere,
        noticePending: hasPendingNotice() || hasLaunchNotice(),
        launchPending,
        remembered: phoneHref(remembered),
      });
      // Nothing is decided, or kept, until an app knows whether a notice launched it.
      if (start === "wait") return;
      placeDecided = true;
      if (start === "restore") {
        restoring = phoneHref(remembered);
        go(remembered, true);
        return;
      }
    }
    if (!keepsPlace(place, restoring !== null)) return;
    restoring = null;
    if (place === saved) return;
    saved = place;
    savePhonePlace(listed, core ?? "");
  }, [core, go, landedHere, launchPending, listed, narrow, path, place]);
}
