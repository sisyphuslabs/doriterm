import type { DesktopUpdateNotice } from "../desktop/update-setting.ts";

/**
 * The one toast a staged update owns: ready, then restarting, replace each other in place, and someone coming back
 * during the countdown closes it. The outcome after a restart is a toast of its own.
 */
export const UPDATE_TOAST_ID = "desktop-update";

export interface UpdateToast {
  readonly id?: string;
  readonly type: "info" | "warning" | "success";
  readonly title: string;
  readonly description: string;
  /** Auto-dismiss after this many ms; the toast stack's default when absent. */
  readonly timeout?: number;
  /** Offers Restart now, which installs the staged update at once. */
  readonly restart: boolean;
}

const sentence = (reason: string): string => `${reason.replace(/[.\s]+$/, "")}.`;

/** The toast for `notice`, or null when the update toast should close (someone came back during the countdown). */
export function updateToast(notice: DesktopUpdateNotice): UpdateToast | null {
  const version = notice.version;
  switch (notice.kind) {
    case "ready":
      return {
        id: UPDATE_TOAST_ID,
        type: "info",
        title: `Doriterm ${version} is ready`,
        description: notice.automatic
          ? "It installs the next time you are away for 15 minutes. Terminals keep running."
          : "Restart to install it, or it installs when you quit Doriterm.",
        timeout: 10_000,
        restart: true,
      };
    case "restarting":
      return {
        id: UPDATE_TOAST_ID,
        type: "warning",
        title: `Restarting to update in ${notice.seconds} seconds`,
        description: `Doriterm ${version} installs while you are away, and terminals keep running. Press a key or move the mouse to put it off.`,
        timeout: notice.seconds * 1000,
        restart: true,
      };
    case "postponed":
      return null;
    case "refused":
      return {
        id: UPDATE_TOAST_ID,
        type: "warning",
        title: `Doriterm ${version} could not be installed`,
        description: `${sentence(notice.message)} Doriterm keeps running on this version. Try again, or download ${version} from get.doriterm.com.`,
        restart: false,
      };
    case "no-space":
      return {
        type: "warning",
        title: `Doriterm ${version} was not installed`,
        description: `It needs ${notice.needsMb} MB of free space${notice.drive === null ? "" : ` on ${notice.drive}`}, and ${notice.freeMb} MB were free. You still have the version from before. Free some space, then restart Doriterm to update.`,
        timeout: 60_000,
        restart: false,
      };
    case "installed":
      return {
        type: "success",
        title: `Updated to Doriterm ${version}`,
        description: "Installed while you were away. Your terminals kept running.",
        restart: false,
      };
    case "not-installed":
      if (notice.asked)
        return {
          type: "warning",
          title: `Doriterm ${version} was not installed`,
          description: `${notice.why === undefined ? "" : `${sentence(notice.why)} `}You still have the version from before. Restart to update again, or download ${version} from get.doriterm.com.`,
          timeout: 60_000,
          restart: false,
        };
      return {
        type: "warning",
        title: `Doriterm ${version} did not install on its own`,
        description: "It installs when you quit Doriterm. Automatic installs skip this version.",
        restart: false,
      };
  }
}
