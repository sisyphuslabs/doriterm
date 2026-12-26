import type { UpdateNotice } from "../shared/update.ts";

/**
 * Notices kept until the page takes them, so one raised before the window loads still shows. What the last run's update
 * came to goes first: a step of the next update must not take its place. Of the steps only the latest counts.
 */
export function pendingNotices(tellPage: () => void) {
  let launch: UpdateNotice | null = null;
  let step: UpdateNotice | null = null;
  return {
    atLaunch(notice: UpdateNotice | undefined): void {
      launch = notice ?? null;
      if (launch !== null) tellPage();
    },
    notify(notice: UpdateNotice): void {
      step = notice;
      tellPage();
    },
    take(): UpdateNotice | null {
      const notice = launch ?? step;
      if (launch === null) step = null;
      else if (step !== null) tellPage();
      launch = null;
      return notice;
    },
  };
}
