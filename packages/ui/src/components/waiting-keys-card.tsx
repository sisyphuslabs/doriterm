import { CornerDownLeft } from "lucide-react";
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
  /** The terminal's own name, as its pane and tab show it. */
  readonly agent: string;
  /** The line the agent asks on, as its screen shows it; none when nothing there reads as one. */
  readonly prompt: string | undefined;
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
 * you badge, the agent's own prompt line, and one button per key, the first the default answer. A tap answers at once
 * and says so on the key until the agent moves on; the card then goes.
 */
export function WaitingKeysCard({
  agent,
  prompt,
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
      <div className="flex items-center gap-2">
        <Badge tone="blocked">
          <StatusIndicator status="blocked" decorative className="-ml-0.5" />
          Needs you
        </Badge>
        <p
          title={`${agent} is waiting for input`}
          className="m-0 min-w-0 flex-1 truncate text-xs text-muted-foreground"
        >
          {agent} is waiting for input
        </p>
      </div>
      {prompt === undefined ? (
        <p className="m-0 text-base font-semibold text-foreground">Waiting for input</p>
      ) : (
        <pre data-waiting-prompt className={answerBlock}>
          {prompt}
        </pre>
      )}
      <div className="flex flex-wrap gap-2 coarse:grid coarse:grid-cols-4">
        {keys.map((each, index) => (
          <Button
            key={each.key}
            variant={index === 0 ? "primary" : "secondary"}
            aria-label={each.name}
            data-pressed={pressed === each.key ? "" : undefined}
            // The terminal keeps its focus: on a phone a focused button would drop the keyboard, or raise none.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPress(each.key)}
            className="h-(--control-sm) min-w-16 gap-1.5 px-3 font-mono data-pressed:ring-2 data-pressed:ring-ring coarse:h-11 coarse:min-w-11"
          >
            {each.label}
            {index === 0 ? <CornerDownLeft aria-hidden className="size-3.5 opacity-70" /> : null}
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
