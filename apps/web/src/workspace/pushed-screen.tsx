import { type ReactNode, useRef } from "react";
import { useEdgeSwipeBack } from "./edge-swipe-back.ts";

/**
 * A phone screen pushed over another: it slides in from the trailing edge when a push reached it (DESIGN.md 6,
 * Standard), and a swipe from the leading edge goes Back. The clip keeps the slide's first frames inside the screen: no
 * sideways scroll or pan while it arrives.
 */
export function PushedScreen(props: {
  readonly arrive: boolean;
  readonly onBack: () => void;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const screen = useRef<HTMLDivElement>(null);
  useEdgeSwipeBack(screen, props.onBack);
  return (
    <div className="h-dvh overflow-x-clip">
      <div
        ref={screen}
        {...(props.arrive ? {} : { "data-arrived": "" })}
        className={`motion-arrive flex h-dvh min-h-0 min-w-0 flex-col pr-(--safe-right) pl-(--safe-left) motion-push ${props.className}`}
      >
        {props.children}
      </div>
    </div>
  );
}
