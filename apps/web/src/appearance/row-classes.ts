/** A group's caption: over its card, inset to the rows' text. */
export const captionClass =
  "px-(--settings-caption-inset) pb-2 text-(length:--settings-caption) leading-4 font-(weight:--settings-caption-weight) [text-transform:var(--settings-caption-case)] text-muted-foreground";

/**
 * A group's rows on their card. A card holding another card draws none itself, so the rows sit on the innermost card
 * whichever level a section groups them at. The card pads both sides; a row reaches over the trailing one by
 * `--settings-row-reach` (rowReachClass), so its divider runs to the card's edge, and anything else on the card keeps that
 * much margin from it. Said the other way round, as a margin on all that is no row and holds none, it was a rule about every
 * element of the page, and now and then restyled a whole terminal when a node came or went beside it (#5100).
 */
export const cardClass =
  "flex flex-col rounded-(--settings-card-radius) bg-(--settings-card-bg) pl-(--settings-card-inset) pr-[var(--settings-row-reach,0px)] [--settings-row-reach:var(--settings-card-inset)] has-[[data-settings-card]]:rounded-none has-[[data-settings-card]]:bg-transparent has-[[data-settings-card]]:pl-0 has-[[data-settings-card]]:[--settings-row-reach:0px]";

/**
 * A row's reach over its card's trailing side, padded by as much so that its own text stays where the card's does. A box
 * between the card and its rows takes it, too, so the rows reach the card's edge inside that box and not out of it.
 */
export const rowReachClass =
  "mr-[calc(-1*var(--settings-row-out,var(--settings-row-reach,0px)))] pr-[var(--settings-row-reach,0px)]";

/**
 * For a list of rows that draws its own dividers or clips: it reaches the card's edge itself, and the rows in it no further.
 */
export const rowListClass = "mr-[calc(-1*var(--settings-row-reach,0px))] [--settings-row-out:0px]";

/**
 * A list row that is not a SettingRow (a link into a sheet, a key, a pack): SettingRow's height, padding and divider.
 * On a card it reaches the card's edge (rowReachClass), so its divider starts at the text and runs to that edge; in a sheet,
 * where nothing sets `--settings-row-reach`, it has no such reach.
 */
export const listRowClass = `flex min-h-(--settings-row-min) items-center gap-3 border-b border-border py-(--settings-row-y) ${rowReachClass} last:border-b-0`;

/** A row's trailing value: the size of its title, quieter by colour. */
export const rowValueClass = "text-(length:--settings-row-title) leading-[1.375rem] text-muted-foreground";

/** The blocks of one section (a notice, a preview, a toolbar, the sub-groups), a group's gap apart; rows among them reach. */
export const sectionStackClass = `flex flex-col gap-(--settings-group-gap) ${rowReachClass}`;

/** A row's second line under its title. */
export const rowDetailClass = "text-(length:--settings-row-detail) leading-5 text-muted-foreground";
