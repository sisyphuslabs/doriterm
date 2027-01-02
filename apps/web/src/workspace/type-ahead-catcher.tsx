import type { RefObject } from "react";
import { CATCHER_ATTRIBUTES } from "./use-type-ahead.ts";

/** The unseen field that holds the keyboard while a terminal asked for starts ({@link CATCHER_ATTRIBUTES}). */
export function TypeAheadCatcher({ catcher }: { readonly catcher: RefObject<HTMLTextAreaElement | null> }) {
  return (
    <textarea
      ref={catcher}
      {...CATCHER_ATTRIBUTES}
      tabIndex={-1}
      className="sr-only"
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
    />
  );
}
