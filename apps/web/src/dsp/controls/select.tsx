import { cn } from "@doriface/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useWidthTier } from "../../device/width-tier.ts";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { clampOffset } from "../input/input-props.ts";
import { Popover, useAsked } from "../popover.tsx";
import { nonEmpty, object, str } from "../props.ts";
import { disabledState } from "./disabled.ts";
import { SelectSearchLine } from "./option-text.tsx";
import { BackToGroups, SelectGroupList, SelectTabs } from "./select-groups.tsx";
import {
  type SelectGroup,
  type SelectOption,
  selectGroups,
  selectTab,
  selectChoosesGroup,
  parseSelectOptions,
  selectActiveValue,
  selectCountLabel,
  selectEmptyText,
} from "./select-options.ts";
import { SelectRows } from "./select-rows.tsx";
import { SelectTrigger } from "./select-trigger.tsx";
import { useMenuPlace } from "./use-menu-place.ts";

export function Select({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const quiet = p["variant"] === "quiet";
  const small = p["size"] === "sm";
  const options = parseSelectOptions(p["options"]);
  const groupIcons = object(p["groupIcons"]);
  const groupLabels = object(p["groupLabels"]);
  const groups = selectGroups(options, groupLabels);
  const tabbed = p["tabs"] === true && groups.length > 0;
  const allLabel = nonEmpty(p["allLabel"]) ?? "All";
  const iconFor = (option: SelectOption): string | undefined =>
    option.icon ?? (option.group === undefined ? undefined : str(groupIcons?.[option.group]));
  const propValue = str(p["value"]);
  const label = str(p["label"]) ?? "";
  const placeholder = str(p["placeholder"]) ?? "";
  const query = str(p["query"]) ?? "";
  const cursor = clampOffset(p["cursor"], query);
  const search = p["search"] === true;
  const { disabled, reason } = disabledState(p);
  const name = str(p["aria"]) ?? (label !== "" ? label : undefined);
  const [askedOpen, askOpen] = useAsked<boolean>(p["open"] === true);
  const [askedValue, askValue] = useAsked<string | undefined>(propValue);
  const open = surface !== null && !disabled && (askedOpen ?? p["open"] === true);
  const value = askedValue ?? propValue;
  const active = selectActiveValue(options, value, str(p["active"]));
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  const { triggerRef, contentRef, anchor, style } = useMenuPlace(open);
  const listId = useId();

  const current = options.find((option) => option.value === value);
  const shownText = nonEmpty(p["shown"]) ?? current?.label ?? value;
  const shownIcon = nonEmpty(p["shownIcon"]) ?? (current === undefined ? undefined : iconFor(current));
  const [pickedTab, pickTab] = useState<string | null | undefined>(undefined);
  const compact = useWidthTier() === "compact";
  const choosingGroup = selectChoosesGroup(compact, tabbed, pickedTab, query);
  const tab = tabbed ? selectTab(groups, pickedTab, current?.group, query) : null;
  useEffect(() => {
    if (!open) pickTab(undefined);
  }, [open]);

  const maxHeight = `${(small ? 26 : 30) * 10}px`;
  const iconOf = (group: SelectGroup): string | undefined => str(groupIcons?.[group.id]);
  const emptyText = selectEmptyText(p["empty"], search, query);
  const countLabel = selectCountLabel(options.length, p["total"], query);
  const searchPlaceholder = placeholder !== "" ? placeholder : "Search…";
  const triggerPlaceholder = placeholder !== "" ? placeholder : "Select…";
  const searching = search && !quiet && open;

  const toggleOpen = (): void => {
    if (surface === null || disabled) return;
    if (open && search && !quiet) return;
    const next = !open;
    openRef.current = next;
    askOpen(next);
    surface.send({ ev: "toggle", id: node.id, open: next });
  };

  const pick = (option: SelectOption): void => {
    if (surface === null || disabled || option.disabled) return;
    const changed = value !== option.value;
    openRef.current = false;
    askValue(option.value);
    askOpen(false);
    if (changed) surface.send({ ev: "change", id: node.id, value: option.value });
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const close = (): void => {
    if (surface === null || !openRef.current) return;
    openRef.current = false;
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const searchLine = (
    <SelectSearchLine query={query} cursor={cursor} count={countLabel} placeholder={searchPlaceholder} />
  );

  return (
    <div
      data-id={node.id}
      data-variant={quiet ? "quiet" : "field"}
      data-size={small ? "sm" : "md"}
      className={cn(
        "sf sf-select relative inline-flex min-w-0 max-w-full flex-col self-start",
        p["fixed"] === true && "shrink-0",
        open && "open",
        search && "search",
        disabled && "disabled",
      )}
    >
      <SelectTrigger
        triggerRef={triggerRef}
        open={open}
        controls={open && anchor !== null ? listId : undefined}
        name={name}
        title={reason ?? str(p["title"])}
        disabled={disabled}
        quiet={quiet}
        small={small}
        label={label}
        text={shownText}
        icon={shownIcon}
        placeholder={triggerPlaceholder}
        searchLine={searching ? searchLine : undefined}
        onToggle={toggleOpen}
      />
      {open && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={close}
          id={listId}
          role="listbox"
          label={name}
          style={style}
          className={cn(
            "min-w-40 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-lg",
            tabbed && compact ? "w-[calc(100vw-1rem)]" : "w-max",
          )}
        >
          <div ref={contentRef} className={cn("min-w-0", tabbed && !compact && "flex items-start gap-1")}>
            {tabbed && !compact ? (
              <SelectTabs
                groups={groups}
                iconOf={iconOf}
                maxHeight={maxHeight}
                onTab={pickTab}
                tab={tab}
                allLabel={allLabel}
                total={options.length}
                name={name}
                small={small}
              />
            ) : null}
            <div className="min-w-0 flex-1">
              {search && quiet ? (
                <div
                  className="sf-select-find mb-1 flex h-7 items-center gap-1.5 rounded-md bg-muted px-2 text-[12.5px]"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  {searchLine}
                </div>
              ) : null}
              {choosingGroup ? (
                <SelectGroupList groups={groups} iconOf={iconOf} maxHeight={maxHeight} onTab={pickTab} />
              ) : (
                <>
                  {tabbed && compact && tab !== null ? (
                    <BackToGroups
                      label={groups.find((group) => group.id === tab)?.label ?? tab}
                      onBack={() => pickTab(undefined)}
                    />
                  ) : null}
                  <SelectRows
                    options={options}
                    groups={groups}
                    tab={tab}
                    value={value}
                    active={active}
                    query={query}
                    search={search}
                    quiet={quiet}
                    small={small}
                    wide={tabbed && !compact}
                    maxHeight={maxHeight}
                    emptyText={emptyText}
                    iconFor={iconFor}
                    onPick={pick}
                  />
                </>
              )}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
