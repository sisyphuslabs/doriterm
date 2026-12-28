import { Button, cn } from "@doriface/ui";
import { Check, Hand, MousePointer2 } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { arrive, ask, leave } from "./page-handover-motion.ts";
import styles from "./page-handover.module.css";

export interface GiveBack {
  /** Giving back did not work; the page is still the person's. */
  readonly failed: boolean;
  /** Settles once the page was given back, or once `failed` says it was not. */
  readonly onGiveBack: () => Promise<void>;
}

/** One place that shows one of several texts and is always as tall as the tallest (page-handover.module.css). */
export function Stack<Name extends string>({
  shown,
  texts,
}: {
  readonly shown: Name;
  readonly texts: Readonly<Record<Name, ReactNode>>;
}) {
  return (
    <div data-slot="handover-stack" className={styles["stack"]}>
      {Object.entries<ReactNode>(texts).map(([name, text]) => (
        <div key={name} data-shown={name === shown ? "" : undefined}>
          {text}
        </div>
      ))}
    </div>
  );
}

export const Title = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-prose font-semibold text-foreground">{children}</p>
);

/** The request in its one form: the agent by its terminal's address, its words between quotes that none of them closes. */
export const Request = ({ by, reason }: { readonly by: string; readonly reason: string }) => (
  <>
    Agent “{by}” asks: <strong className="font-semibold text-foreground">“{reason.replaceAll(/["“”„‟]/g, "'")}”</strong>
  </>
);

/**
 * What the strip over a handed page and the row at the top of the window share (#5510): the hand, the words and Give
 * back in one row, and their coming and going. It keeps one height from arrival to end and draws nothing once it left.
 */
export function HandoverFrame({
  by,
  asks,
  row = false,
  words,
  failed,
  onGiveBack,
  onLeft,
  ...props
}: GiveBack &
  Omit<ComponentProps<"div">, "children" | "className"> & {
    readonly by: string;
    /** The person is asked for something now; until then there is no button. */
    readonly asks: boolean;
    /** At the top of the window, lower and clear of the window's own buttons. */
    readonly row?: boolean;
    /** What it says, before and after the page is given back. */
    readonly words: (back: boolean) => ReactNode;
    /** Its last motion ended; it draws nothing from here on. */
    readonly onLeft?: (() => void) | undefined;
  }) {
  const frame = useRef<HTMLDivElement>(null);
  /** The arrival's motions, over. */
  const landed = useRef<Promise<unknown>>(null);
  const [giving, setGiving] = useState(false);
  const [given, setGiven] = useState(false);
  const [gone, setGone] = useState(false);
  const back = given && !failed;
  const left = useEffectEvent(() => {
    setGone(true);
    onLeft?.();
  });

  useLayoutEffect(() => {
    if (frame.current === null) return undefined;
    const moves = arrive(frame.current);
    landed.current = Promise.allSettled(moves.map((move) => move.finished));
    return () => moves.forEach((move) => move.cancel());
  }, []);

  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    void landed.current?.then(() => (live && frame.current !== null ? ask(frame.current) : undefined));
    return () => {
      live = false;
    };
  }, [asks]);

  useLayoutEffect(() => {
    if (!back || frame.current === null) return undefined;
    const moves = leave(frame.current);
    let live = true;
    void Promise.allSettled(moves.map((move) => move.finished)).then(() => (live ? left() : undefined));
    return () => {
      live = false;
      moves.forEach((move) => move.cancel());
    };
  }, [back]);

  if (gone) return null;
  const giveBack = async (): Promise<void> => {
    setGiven(false);
    setGiving(true);
    try {
      await onGiveBack();
      setGiven(true);
    } finally {
      setGiving(false);
    }
  };
  return (
    <div {...props} ref={frame} data-row={row ? "" : undefined} className={styles["strip"]}>
      <div data-part="body" className={styles["body"]}>
        <span data-part="token" data-tone={back ? "done" : asks ? "ask" : undefined} className={styles["token"]}>
          <span data-part="halo" className={styles["halo"]} />
          <span data-part="hand" className={back ? "invisible" : undefined}>
            <Hand aria-hidden className="size-5" />
          </span>
          <span data-part="check" className={back ? undefined : "invisible"}>
            <Check aria-hidden className="size-5" />
          </span>
        </span>
        <div role="status" className="min-w-0 text-xs text-muted-foreground">
          {words(back)}
        </div>
        <Button
          data-part="give"
          variant="primary"
          loading={giving}
          aria-disabled={back}
          className={cn(styles["give"], !asks && "invisible")}
          onClick={() => (back ? undefined : void giveBack())}
        >
          <Stack shown={back ? "back" : "give"} texts={{ give: "Give back", back: "Given back" }} />
        </Button>
      </div>
      <span data-part="pointer" aria-hidden className={cn(styles["pointer"], "text-2xs font-semibold")}>
        <MousePointer2 className="size-5 shrink-0 fill-current" />
        <span>{by}</span>
      </span>
    </div>
  );
}
