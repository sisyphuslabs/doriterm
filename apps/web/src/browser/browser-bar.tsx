import { IconButton, cn, inputClass } from "@doriface/ui";
import { ChevronLeft, ChevronRight, RotateCw, X } from "lucide-react";
import type { FormEvent, Ref } from "react";
import type { BrowserCommand } from "./browser-bridge.ts";

type PageCommand = Extract<BrowserCommand["kind"], "back" | "forward" | "reload" | "stop">;

/**
 * A browser pane's toolbar (design screen 3): Back, Forward, Reload or Stop, and the address field. `via` names
 * the machine whose localhost the address is; `live` is false where no page loads here, which disables the page buttons.
 */
export function BrowserBar({
  address,
  via,
  live,
  loading,
  canGoBack,
  canGoForward,
  focusAddress = false,
  addressRef,
  onAddress,
  onSubmit,
  onCommand,
}: {
  readonly address: string;
  readonly via: string | null;
  readonly live: boolean;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** A pane opened with no address takes the keyboard in its address field. */
  readonly focusAddress?: boolean;
  /** The address field, which ⌘L (Ctrl+L, Alt+D, F6) focuses and selects (#3449). */
  readonly addressRef?: Ref<HTMLInputElement>;
  readonly onAddress: (typed: string) => void;
  readonly onSubmit: (event: FormEvent) => void;
  readonly onCommand: (kind: PageCommand) => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      data-slot="browser-bar"
      className="flex min-h-9 min-w-0 shrink-0 items-center gap-1 border-b border-border px-1.5 py-1 coarse:gap-0.5 coarse:px-2 coarse:py-1.5"
    >
      <IconButton
        label="Back"
        icon={<ChevronLeft />}
        disabled={!live || !canGoBack}
        onClick={() => onCommand("back")}
      />
      <IconButton
        label="Forward"
        icon={<ChevronRight />}
        disabled={!live || !canGoForward}
        onClick={() => onCommand("forward")}
      />
      <IconButton
        label={loading ? "Stop" : "Reload"}
        icon={loading ? <X /> : <RotateCw />}
        disabled={!live}
        onClick={() => onCommand(loading ? "stop" : "reload")}
      />
      <label
        data-slot="browser-address"
        className={cn(
          inputClass,
          "ml-1 flex h-(--control-sm) min-w-0 flex-1 cursor-text items-center gap-2 px-2.5 text-sm has-focus-visible:border-ring coarse:px-3",
        )}
      >
        <input
          ref={addressRef}
          aria-label="Address"
          placeholder="Enter an address"
          autoFocus={focusAddress}
          value={address}
          onChange={(event) => onAddress(event.target.value)}
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-foreground outline-none"
        />
        {via === null ? null : (
          <span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">via {via}</span>
        )}
      </label>
    </form>
  );
}
