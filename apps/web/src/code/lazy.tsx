import { lazy } from "react";

/**
 * Pierre's code view, loaded the first time a pane draws one so app start never pays for it. A diff pane loads its own
 * module the same way (`lazy(() => import("./diff-view.tsx"))`), and that module imports code-theme.ts for the colours.
 */
export const LazyCodeFile = lazy(() => import("./code-file.tsx"));
