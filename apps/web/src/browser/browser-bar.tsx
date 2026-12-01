import { IconButton, cn, inputClass } from "@doriface/ui";
import { ChevronLeft, ChevronRight, RotateCw, X } from "lucide-react";
import type { FormEvent } from "react";
import type { BrowserCommand } from "./browser-bridge.ts";

type PageCommand = Exclude<BrowserCommand, { readonly kind: "navigate" }>["kind"];

/**
 * A browser pane's toolbar (design screen 3): Back, Forward, Reload or Stop, the address field, and Close. `via` names
 * the machine whose localhost the address is; `live` is false where no page loads here, which disables the page buttons.
 */
export function BrowserBar({
  address,
  via,
  live,
  loading,
  canGoBack,
  canGoForward,
  onAddress,
  onSubmit,
  onCommand,
  onClose,
}: {
  readonly address: string;
  readonly via: string | null;
  readonly live: boolean;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly onAddress: (typed: string) => void;
  readonly onSubmit: (event: FormEvent) => void;
  readonly onCommand: (kind: PageCommand) => void;
  readonly onClose: () => void;
}) {
  return (
    <form onSubmit={onSubmit} className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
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
          "ml-1 flex h-(--control-sm) flex-1 cursor-text items-center gap-2 px-2.5 text-sm has-focus-visible:border-ring",
        )}
      >
        <input
          aria-label="Address"
          value={address}
          onChange={(event) => onAddress(event.target.value)}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
        />
        {via === null ? null : <span className="shrink-0 text-xs text-muted-foreground">via {via}</span>}
      </label>
      <IconButton label="Close browser" icon={<X />} onClick={onClose} className="ml-1" />
    </form>
  );
}
