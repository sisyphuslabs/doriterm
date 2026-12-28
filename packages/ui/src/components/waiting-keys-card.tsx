import { cn } from "../lib/cn.ts";
import { answerBlock, answerFrame } from "./answer-frame.ts";
import { Badge } from "./badge.tsx";
import { Button } from "./button.tsx";
import { StatusIndicator } from "./status.tsx";

/** One key the waiting agent is answered with: what it presses, the cap drawn on it, and its spoken name. */
export interface WaitingKey {
  readonly key: string;
  readonly label: string;
  readonly name: string;
}

export interface WaitingKeysCardProps {
  /** The line the agent asks on, as its screen shows it; none when nothing there reads as one. */
  readonly prompt: string | undefined;
  /** The agent drew only part of its question: the screen is too small for the whole of it. */
  readonly part?: boolean;
  readonly keys: readonly WaitingKey[];
  /** The key last pressed, from the tap until the agent moves on. */
  readonly pressed: string | undefined;
  /** The latest press did not reach the terminal. */
  readonly failed: boolean;
  readonly onPress: (key: string) => void;
  readonly className?: string;
}

/**
 * A waiting agent with no dialog a card can be drawn for (#1527), as mockup P4 draws the answer card (#3269): the Needs
 * you badge, the title, the agent's own prompt line in the command box, where the answer is given, and one button per key.
 * A tap presses that key at once and says so on it until the agent moves on; the card then goes.
 */
export function WaitingKeysCard({
  prompt,
  part = false,
  keys,
  pressed,
  failed,
  onPress,
  className,
  ...rest
}: WaitingKeysCardProps & Readonly<Record<`data-${string}`, string>>) {
  const said = keys.find((each) => each.key === pressed);
  return (
    <section
      {...rest}
      role="group"
      aria-label="Answer the waiting agent"
      className={cn(answerFrame, "border-status-blocked", className)}
    >
      <Badge tone="blocked" className="self-start">
        <StatusIndicator status="blocked" decorative className="-ml-0.5" />
        Needs you
      </Badge>
      <p className="m-0 text-base font-semibold text-pretty text-foreground">Waiting for input</p>
      {prompt === undefined ? null : (
        <pre data-waiting-prompt className={answerBlock}>
          {prompt}
        </pre>
      )}
      <p className="m-0 text-pretty text-muted-foreground">
        {part
          ? "The question is longer than this screen. Open the terminal on a bigger screen to read all of it and answer it there."
          : "Read the question in the terminal above and answer it there."}
      </p>
      <div className="flex flex-wrap gap-2 coarse:grid coarse:grid-cols-3">
        {keys.map((each) => (
          <Button
            key={each.key}
            variant="secondary"
            aria-label={each.name}
            data-pressed={pressed === each.key ? "" : undefined}
            // The terminal keeps its focus: on a phone a focused button would drop the keyboard, or raise none.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPress(each.key)}
            className="h-(--control-sm) min-w-16 gap-1.5 px-3 font-mono data-pressed:ring-2 data-pressed:ring-ring coarse:h-11 coarse:min-w-11"
          >
            {each.label}
          </Button>
        ))}
      </div>
      {failed ? (
        <p role="alert" className="m-0 text-xs font-medium text-destructive">
          That key did not reach the terminal
        </p>
      ) : said === undefined ? null : (
        <p className="m-0 text-xs text-muted-foreground">Sent {said.name}, waiting for the agent…</p>
      )}
    </section>
  );
}
