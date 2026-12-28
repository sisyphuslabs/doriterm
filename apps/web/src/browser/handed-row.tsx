import { type GiveBack, HandoverFrame, Request, Stack, Title } from "./page-handover-frame.tsx";

export interface HandedRowProps extends GiveBack {
  /** The agent that gave the page, by its terminal's address (`t7`). */
  readonly by: string;
  /** What it asks, in its own words. */
  readonly reason: string;
  /** The page's scheme and host; null when it had no web address. */
  readonly site: string | null;
  readonly since: number;
  /** The pane that showed the page is gone. */
  readonly gone: boolean;
  /** How many other pages wait out of view, after this one. */
  readonly more: number;
  /** The row has left after Give back. */
  readonly onLeft?: () => void;
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The row at the top of the window while a page an agent handed to the person is not in view (#5510, DESIGN.md 5 b3):
 * the turn ends only with their press, so the press is never out of reach. It lies in the layout, above every route,
 * where no page's native view covers it.
 */
export function HandedRow({ by, reason, site, since, gone, more, failed, onGiveBack, onLeft }: HandedRowProps) {
  return (
    <HandoverFrame
      data-slot="handed-row"
      data-titlebar=""
      row
      by={by}
      asks
      failed={failed}
      onGiveBack={onGiveBack}
      onLeft={onLeft}
      words={(back) => (
        <Stack
          shown={back ? "back" : failed ? "kept" : "asks"}
          texts={{
            asks: gone ? (
              <>
                <Title>The page is closed. Give the browser back to agents?</Title>
                Agents cannot use browser panes until then. {site ?? "The page"} was handed to you {WHEN.format(since)}.
                <More count={more} />
              </>
            ) : (
              <>
                <p className="text-prose">
                  <Request by={by} reason={reason} />
                </p>
                {site ?? "The page"} was handed to you {WHEN.format(since)}.
                <More count={more} />
              </>
            ),
            kept: <Title>That did not work. Check the connection and try again.</Title>,
            back: <Title>{gone ? "Agents can use browser panes again" : `Agent “${by}” has the page again`}</Title>,
          }}
        />
      )}
    />
  );
}

const More = ({ count }: { readonly count: number }) =>
  count === 0 ? null : <span className="whitespace-nowrap">{` ${count} more after this.`}</span>;
