import { terminalNotes } from "./terminal-notes.ts";

/**
 * Why a terminal's history may be missing output (#2033): `reconnect` when the connection dropped while its view was
 * painted, `stream` when the core ended the terminal's stream on a live connection and the view attached again.
 */
export type HistoryGapCause = "reconnect" | "stream";

/**
 * Which terminals' history is missing output, by address, until the person dismisses the note. A reattach reads back
 * what scrolled off meanwhile (history-backfill.ts), so a note is raised only when the core no longer gave all of it
 * back. A reconnect, once raised, is not turned back into a lost stream.
 */
export const historyGaps = terminalNotes<HistoryGapCause>((now) => now === "reconnect");

export const noteHistoryGap = historyGaps.note;
/** The person has read the note: it goes until the terminal loses output again. */
export const dismissHistoryGap = historyGaps.dismiss;
/** The view was attached anew, with its history played back: nothing it shows is missing any more. */
export const clearHistoryGap = historyGaps.dismiss;
export const keepHistoryGapsOf = historyGaps.keepOf;
export const historyGapFor = historyGaps.of;
export const useHistoryGap = historyGaps.use;
