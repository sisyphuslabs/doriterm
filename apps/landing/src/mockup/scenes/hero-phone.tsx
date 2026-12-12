import { ChevronLeft, Ellipsis } from "lucide-react";
import {
  ApprovalBanner,
  ExtraKeysBar,
  IconButton,
  StatusChip,
  TerminalPreview,
  type ApprovalBannerState,
  type TerminalLine,
} from "@doriface/ui";
import { linesUntil, stepAt, useSceneClock } from "../clock.ts";
import { APPROVAL, DEPLOY_LINES } from "../fixtures.ts";

const LOOP_MS = 12_000;
const CARD_AT = 3_200;
const STILL_MS = 5_000;
const STEPS = [CARD_AT, 7_400, 8_000, 9_000] as const;

const PUSHED: readonly TerminalLine[] = [
  [{ text: "  ✓ pushed  ", color: 2 }, { text: "origin/release" }],
  [{ text: "● ", color: 3 }, { text: "Watching the release build." }],
];

const TIMED_LINES = [
  ...DEPLOY_LINES.map((line, index) => [300 + index * 380, line] as const),
  ...PUSHED.map((line, index) => [STEPS[3] + 300 + index * 500, line] as const),
];

function cardAt(step: number): ApprovalBannerState | null {
  switch (step) {
    case 0:
      return { kind: "waiting" };
    case 1:
      return { kind: "sending", choice: { kind: "option", option: "1" } };
    case 2:
      return { kind: "answered", label: "Yes", declined: false, where: "from this phone" };
    default:
      return null;
  }
}

/** The hero's phone: Claude Code asks before it pushes, the card sits under the output, and one tap answers it. */
export function HeroPhone() {
  const { ms } = useSceneClock(LOOP_MS, STILL_MS, 0);
  const step = stepAt(STEPS, ms);
  const card = cardAt(step);
  const waiting = step >= 0 && step < 2;
  return (
    <div data-density="coarse" data-insets="phone" className="relative flex h-full min-h-0 flex-col bg-card text-base">
      <header className="box-content flex h-12 shrink-0 items-center gap-1 border-b border-border bg-chrome px-1.5 pt-(--safe-top)">
        <IconButton label="Back to agents" icon={<ChevronLeft />} size="md" />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h1 className="truncate text-base font-semibold text-foreground">deploy</h1>
          <StatusChip status={waiting ? "blocked" : "working"} />
        </div>
        <IconButton label="Terminal actions" icon={<Ellipsis />} size="md" />
      </header>
      <TerminalPreview
        lines={linesUntil(TIMED_LINES, ms)}
        cursor={card === null}
        label="deploy output"
        className="min-h-0 flex-1 text-[0.75rem]"
      />
      {card === null ? null : (
        <div className="flex shrink-0 flex-col items-center px-2 pb-2">
          <ApprovalBanner key={step === 0 ? "ask" : "answer"} prompt={APPROVAL} state={card} className="w-full" />
        </div>
      )}
      <ExtraKeysBar className="pb-[calc(var(--safe-bottom)+0.25rem)]" />
      <span
        aria-hidden
        className="absolute bottom-2 left-1/2 h-1.5 w-32 -translate-x-1/2 rounded-full bg-foreground/80"
      />
    </div>
  );
}
