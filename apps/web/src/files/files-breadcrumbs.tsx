import { cn, IconButton, Menu, MenuItem } from "@doriface/ui";
import { ChevronRight, Home } from "lucide-react";
import { Fragment, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type BreadcrumbSegment, foldBreadcrumbs, type FoldedBreadcrumbs, pathSegments } from "./files-path.ts";

const SEGMENT_BUTTON = cn(
  "inline-flex h-7 shrink-0 items-center justify-center rounded-md px-1.5 text-xs text-muted-foreground outline-none whitespace-nowrap",
  "hover:bg-hover hover:text-foreground active:bg-selected coarse:min-h-11 coarse:min-w-11 coarse:px-2.5",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

const CURRENT_SEGMENT =
  "inline-flex h-7 shrink-0 items-center px-1.5 text-xs font-medium text-foreground whitespace-nowrap coarse:min-h-11";

const SEPARATOR = "flex shrink-0 items-center px-0.5 text-muted-foreground/70 select-none";

const sameFold = (a: FoldedBreadcrumbs, b: FoldedBreadcrumbs): boolean =>
  a.root?.path === b.root?.path &&
  a.folded.length === b.folded.length &&
  a.tail.length === b.tail.length &&
  a.folded.every((seg, index) => seg.path === b.folded[index]?.path) &&
  a.tail.every((seg, index) => seg.path === b.tail[index]?.path);

export interface FilesPathBarProps {
  readonly folder: string;
  readonly homes: readonly string[];
  readonly onHome: () => void;
  readonly onNavigate: (folder: string) => void;
  /** Compact machine chip selector rendered ahead of Home when pane width < 480px. */
  readonly leading?: ReactNode;
}

/**
 * Single-line Files toolbar (#3421): optional compact machine chip, Home button (`~`), and width-measured breadcrumbs
 * that fold whole middle ancestors left-to-right into one clickable ellipsis menu without ever folding the current folder.
 */
export function FilesPathBar({ folder, homes, onHome, onNavigate, leading }: FilesPathBarProps) {
  const segments = useMemo(() => pathSegments(folder, homes), [folder, homes]);
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<FoldedBreadcrumbs>(() => foldBreadcrumbs(segments, [], 0, 0, 0));

  useLayoutEffect(() => {
    const nav = navRef.current;
    const measure = measureRef.current;
    const recompute = () => {
      if (nav === null || measure === null) return;
      const available = nav.clientWidth;
      const widths = [...measure.querySelectorAll<HTMLElement>("[data-measure-segment]")].map(
        (el) => el.getBoundingClientRect().width,
      );
      const sepWidth = measure.querySelector<HTMLElement>("[data-measure-sep]")?.getBoundingClientRect().width ?? 0;
      const ellipsisWidth =
        measure.querySelector<HTMLElement>("[data-measure-ellipsis]")?.getBoundingClientRect().width ?? 0;
      const next = foldBreadcrumbs(segments, widths, sepWidth, ellipsisWidth, available);
      setFolded((before) => (sameFold(before, next) ? before : next));
    };

    recompute();
    if (nav === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(recompute);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [segments]);

  const activeFold: FoldedBreadcrumbs =
    folded.tail.at(-1)?.path === segments.at(-1)?.path ? folded : foldBreadcrumbs(segments, [], 0, 0, 0);
  const root = activeFold.root;
  const [edges, setEdges] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (nav === null) return;
    const update = () => {
      const left = nav.scrollLeft > 1;
      const right = nav.scrollWidth - nav.clientWidth - nav.scrollLeft > 1;
      setEdges((before) => (before.left === left && before.right === right ? before : { left, right }));
    };
    update();
    nav.addEventListener("scroll", update);
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    return () => {
      nav.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [activeFold]);

  return (
    <div
      data-slot="files-toolbar"
      className="flex min-w-0 shrink-0 items-center gap-1 border-b border-border px-2 py-1 coarse:gap-2"
    >
      {leading}
      <IconButton
        label="Home folder"
        icon={<Home aria-hidden className="size-3.5" />}
        onClick={onHome}
        className="size-7 shrink-0 text-muted-foreground coarse:size-11"
      />
      <nav
        ref={navRef}
        aria-label="Path"
        data-slot="files-breadcrumbs"
        data-scroll-edges={edges.left ? (edges.right ? "both" : "left") : edges.right ? "right" : "none"}
        style={{
          maskImage: edges.left
            ? edges.right
              ? "linear-gradient(to right, transparent, black 1rem, black calc(100% - 1rem), transparent)"
              : "linear-gradient(to right, transparent, black 1rem)"
            : edges.right
              ? "linear-gradient(to right, black calc(100% - 1rem), transparent)"
              : undefined,
        }}
        className="relative flex min-w-0 flex-1 items-center overflow-x-auto"
      >
        <div
          ref={measureRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute top-0 left-0 flex w-0 items-center overflow-hidden whitespace-nowrap"
        >
          {segments.map((segment, index) => (
            <span
              key={`${index}:${segment.path}`}
              data-measure-segment
              className={index === segments.length - 1 ? CURRENT_SEGMENT : SEGMENT_BUTTON}
            >
              {segment.label}
            </span>
          ))}
          <span data-measure-sep className={SEPARATOR}>
            <ChevronRight aria-hidden className="size-3" />
          </span>
          <span data-measure-ellipsis className={SEGMENT_BUTTON}>
            …
          </span>
        </div>

        <ol className="flex min-w-0 flex-1 items-center whitespace-nowrap">
          {root === null ? null : (
            <li className="flex shrink-0 items-center">
              <button
                type="button"
                data-slot="files-breadcrumb"
                onClick={() => onNavigate(root.path)}
                className={SEGMENT_BUTTON}
              >
                {root.label}
              </button>
              <span aria-hidden className={SEPARATOR}>
                <ChevronRight className="size-3" />
              </span>
            </li>
          )}

          {activeFold.folded.length === 0 ? null : (
            <li className="flex shrink-0 items-center">
              <Menu
                align="start"
                trigger={
                  <button
                    type="button"
                    data-slot="files-breadcrumbs-ellipsis"
                    aria-label="Show parent folders"
                    className={SEGMENT_BUTTON}
                  >
                    …
                  </button>
                }
              >
                {activeFold.folded.map((segment: BreadcrumbSegment) => (
                  <MenuItem key={segment.path} onClick={() => onNavigate(segment.path)}>
                    {segment.label}
                  </MenuItem>
                ))}
              </Menu>
              <span aria-hidden className={SEPARATOR}>
                <ChevronRight className="size-3" />
              </span>
            </li>
          )}

          {activeFold.tail.map((segment, index) => {
            const isCurrent = index === activeFold.tail.length - 1;
            return (
              <Fragment key={segment.path}>
                <li className="flex shrink-0 items-center">
                  {isCurrent ? (
                    <span aria-current="page" data-slot="files-breadcrumb-current" className={CURRENT_SEGMENT}>
                      {segment.label}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        data-slot="files-breadcrumb"
                        onClick={() => onNavigate(segment.path)}
                        className={SEGMENT_BUTTON}
                      >
                        {segment.label}
                      </button>
                      <span aria-hidden className={SEPARATOR}>
                        <ChevronRight className="size-3" />
                      </span>
                    </>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
