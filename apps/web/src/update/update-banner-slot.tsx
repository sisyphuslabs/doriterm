import { lazy, Suspense } from "react";
import { useUpdateBanner } from "./update-store.ts";

const LazyUpdateBanner = lazy(() => import("./update-banner.tsx").then((module) => ({ default: module.UpdateBanner })));

/**
 * Keeps `UpdateBanner` (and its icons) off the initial bundle graph until an update is ready to show.
 */
export function UpdateBannerSlot({ className }: { readonly className?: string }) {
  const update = useUpdateBanner();
  if (update === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyUpdateBanner {...(className === undefined ? {} : { className })} />
    </Suspense>
  );
}
