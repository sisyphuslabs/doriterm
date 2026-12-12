import { FindBar } from "@doriface/ui";
import type { Ref } from "react";
import type { PageFind } from "./use-browser-keys.ts";

/**
 * Find in page for a browser pane (⌘F / Ctrl+F, #3449), in a strip under its toolbar: the page's native view draws over
 * anything laid on its box. Enter and Shift+Enter step, Escape closes it.
 */
export function PageFindBar({
  inputRef,
  find,
  onQueryChange,
  onStep,
  onClose,
}: {
  readonly inputRef: Ref<HTMLInputElement>;
  readonly find: PageFind;
  readonly onQueryChange: (query: string) => void;
  readonly onStep: (forward: boolean) => void;
  readonly onClose: () => void;
}) {
  const { found } = find;
  return (
    <FindBar
      inputRef={inputRef}
      scope="page"
      query={find.query}
      onQueryChange={onQueryChange}
      result={
        find.query === "" || found === null
          ? null
          : { current: found.active === 0 ? null : found.active - 1, total: found.total }
      }
      onNext={() => onStep(true)}
      onPrevious={() => onStep(false)}
      onClose={onClose}
      className="mx-1.5 my-1 shrink-0 shadow-none sm:ml-auto sm:w-[22rem]"
    />
  );
}
