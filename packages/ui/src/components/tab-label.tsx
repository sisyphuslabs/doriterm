import { useLayoutEffect, useRef, useState } from "react";

/**
 * A tab's title, cut at 170 px with an ellipsis; only a title cut short carries a tooltip with the whole of it (an agent's
 * long name, #1541), so a title that fits has none (#478).
 */
export function TabLabel({ text }: { readonly text: string }) {
  const [clipped, setClipped] = useState(false);
  const label = useRef<HTMLSpanElement>(null);
  // Measured again for a new title, whose box can keep its width while the text inside it grows past it.
  useLayoutEffect(() => {
    const element = label.current;
    if (element === null) return undefined;
    const check = (): void => setClipped(element.scrollWidth > element.clientWidth + 1);
    const observer = new ResizeObserver(check);
    observer.observe(element);
    check();
    return () => observer.disconnect();
  }, [text]);
  return (
    // Positioned above the tab button's hit layer (its ::after), so a pointer over the label reaches this title (#1530).
    <span ref={label} title={clipped ? text : undefined} className="relative z-[1] max-w-[170px] truncate">
      {text}
    </span>
  );
}
