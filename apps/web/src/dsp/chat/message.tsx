import { cn } from "@doriface/ui";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import {
  messageVariant,
  messageSide,
  type MessageAction,
  parseReactions,
  actionParts,
  parseActions,
  messageCopyText,
} from "./message-props.ts";
import { nonEmpty } from "../props.ts";
import { ReactionChip } from "./reaction-chip.tsx";

export function Message({
  node,
  renderChild,
}: {
  readonly node: DspNode;
  readonly renderChild: (child: DspNode) => ReactNode;
}): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant = messageVariant(p["variant"]);
  const side = messageSide(p["side"]);
  const author = nonEmpty(p["author"]);
  const time = nonEmpty(p["time"]);
  const status = nonEmpty(p["status"]);
  const continued = p["continued"] === true;
  const pending = p["pending"] === true;
  const always = p["reveal"] === "always";
  const reactions = parseReactions(p["reactions"]);
  const actions = parseActions(p["actions"]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (copiedIndex === null) return undefined;
    const timer = window.setTimeout(() => setCopiedIndex(null), 1200);
    return () => window.clearTimeout(timer);
  }, [copiedIndex]);

  if (p["hidden"] === true) return null;

  const avatarId = nonEmpty(p["avatar"]);
  const avatarIndex = avatarId === undefined ? -1 : node.c.findIndex((child) => child.id === avatarId);
  const avatarChild = avatarIndex < 0 ? undefined : node.c[avatarIndex];
  const bodyChildren = avatarIndex < 0 ? node.c : node.c.filter((_, index) => index !== avatarIndex);
  const endSide = side === "end" && variant !== "flat";
  const showAvatar = avatarChild !== undefined && !continued && !endSide;
  const grid =
    variant === "flat" || (variant === "bubble" && side === "start") || (variant === "auto" && side === "start");
  const showHead = !continued && !endSide && (author !== undefined || time !== undefined);
  const stamp = variant === "flat" && continued && time !== undefined ? time : undefined;
  const avShown = variant === "flat" || side === "start";
  const showFooterTime = endSide && time !== undefined;
  const footerStatus = status ?? (showFooterTime ? time : undefined);
  const footShown = actions.length > 0 || footerStatus !== undefined;
  const bubble =
    ((variant === "auto" || variant === "bubble") && side === "end") || (variant === "bubble" && side === "start");
  const bodyBubble =
    bubble &&
    cn(
      "rounded-[18px] px-4 py-2.5",
      side === "end" ? "rounded-br-[6px] bg-primary/15" : "rounded-bl-[6px] bg-muted",
      variant === "bubble" && continued && (side === "end" ? "rounded-tr-[6px]" : "rounded-tl-[6px]"),
      side === "end" ? "max-w-[78%] self-end sm:max-w-[560px]" : "max-w-[78%]",
      side === "end" && pending && "opacity-60",
    );

  const runAction = (action: MessageAction, index: number): void => {
    if (surface === null) return;
    const parts = actionParts(action.act);
    if (parts.act === "copy") {
      void navigator.clipboard?.writeText(messageCopyText(bodyChildren));
      setCopiedIndex(index);
      return;
    }
    if (parts.act === "toggle") return;
    surface.send({
      ev: "action",
      id: node.id,
      act: parts.act,
      ...(parts.value === undefined ? {} : { value: parts.value }),
    });
  };

  const layout =
    variant === "flat"
      ? "grid grid-cols-[32px_minmax(0,1fr)] gap-x-2 gap-y-1"
      : variant === "bubble" && side === "start"
        ? "grid grid-cols-[28px_minmax(0,1fr)] gap-x-2 gap-y-1"
        : variant === "auto" && side === "start"
          ? "grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 gap-y-1"
          : "flex flex-col gap-1";
  const row = (column: number, rowNumber: number): string => (grid ? `col-start-${column} row-start-${rowNumber}` : "");

  return (
    <div
      data-id={node.id}
      data-variant={variant}
      data-side={side}
      role="article"
      className={cn(
        "sf sf-message group relative min-w-0",
        layout,
        continued ? "continued mt-[2px]" : "mt-3",
        showAvatar && "has-av",
        always && "reveal",
        pending && "pending",
        endSide && "items-end",
        variant === "flat" &&
          "rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50 motion-reduce:transition-none",
      )}
    >
      <div
        className={cn(
          "sf-msg-av flex shrink-0 items-center justify-center",
          variant === "auto" ? "w-5" : variant === "bubble" ? "w-7" : "w-8",
          row(1, 1),
          grid ? "self-start" : "",
          !avShown && "hidden",
          (!avShown || (!showAvatar && stamp === undefined)) && "sf-hidden",
          stamp !== undefined && "relative",
        )}
      >
        {showAvatar && avatarChild !== undefined ? (
          <div
            className={cn(
              "sf-msg-pic shrink-0 overflow-hidden rounded-full",
              variant === "auto" ? "size-5" : variant === "bubble" ? "size-7" : "size-8",
            )}
          >
            {renderChild(avatarChild)}
          </div>
        ) : null}
        {stamp === undefined ? null : (
          <span
            aria-hidden="true"
            className="sf-msg-stamp text-[11px] tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 motion-reduce:transition-none"
          >
            {stamp}
          </span>
        )}
      </div>

      <div className={cn("sf-msg-head flex min-w-0 items-baseline gap-2", row(2, 1), !showHead && "hidden sf-hidden")}>
        {author === undefined ? null : (
          <span className="sf-msg-author truncate text-[13px] font-medium text-foreground">{author}</span>
        )}
        {time === undefined ? null : (
          <span className="sf-msg-time shrink-0 text-[11px] tabular-nums text-muted-foreground">{time}</span>
        )}
      </div>

      <div
        className={cn(
          "sf-msg-body flex min-w-0 flex-col gap-2",
          row(2, 2),
          bodyChildren.length === 0 && "hidden sf-hidden",
          bodyBubble,
          !bubble && "text-[13.5px] leading-relaxed",
        )}
      >
        {bodyChildren.map((child) => (
          <Fragment key={child.id}>{renderChild(child)}</Fragment>
        ))}
      </div>

      <div
        role="group"
        aria-label="Reactions"
        className={cn(
          "sf-msg-reacts flex flex-wrap gap-1",
          row(2, 3),
          endSide && "justify-end",
          reactions.length === 0 && "hidden sf-hidden",
        )}
      >
        {reactions.map((reaction, index) => (
          <ReactionChip
            key={`${index}-${reaction.text}`}
            nodeId={node.id}
            reaction={reaction}
            index={index}
            send={surface === null ? null : surface.send}
          />
        ))}
      </div>

      <div
        className={cn(
          "sf-msg-foot flex min-w-0 items-center gap-2",
          row(2, 4),
          !grid && "w-full",
          endSide && "justify-end",
          !footShown && "hidden sf-hidden",
        )}
      >
        <div
          role="toolbar"
          aria-label="Message actions"
          className={cn(
            "sf-msg-acts flex items-center gap-1",
            variant === "flat" &&
              "absolute right-2 top-1.5 rounded-md border border-border bg-popover/85 p-0.5 shadow-sm backdrop-blur",
            !always &&
              "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none",
            actions.length === 0 && "hidden sf-hidden",
          )}
        >
          {actions.map((action, index) => {
            const copied = copiedIndex === index;
            const title = copied ? "Copied" : action.title;
            return (
              <button
                key={`${index}-${action.act}`}
                type="button"
                tabIndex={-1}
                data-act={action.act}
                title={title}
                aria-label={title}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  runAction(action, index);
                }}
                className={cn(
                  "sf-msg-act inline-flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-md px-1 text-muted-foreground hover:bg-muted hover:text-foreground",
                  copied && "text-affirmative",
                )}
              >
                <Glyph name={copied ? "check" : action.icon} size={14} />
                {copied ? <span className="text-[11px]">Copied</span> : null}
              </button>
            );
          })}
        </div>
        <span
          className={cn(
            "sf-msg-status text-[11px] tabular-nums text-muted-foreground",
            pending && status !== undefined && "sf-fx-shimmer animate-pulse motion-reduce:animate-none",
            footerStatus === undefined && "hidden sf-hidden",
          )}
        >
          {footerStatus}
        </span>
      </div>
    </div>
  );
}
