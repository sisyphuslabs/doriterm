/** electron-updater's own mark that Squirrel.Mac has fetched an update. */
interface MacUpdater {
  squirrelDownloadedUpdate: boolean;
}

const isMacUpdater = (updater: object): updater is MacUpdater => "squirrelDownloadedUpdate" in updater;

/**
 * macOS: before Squirrel.Mac is handed a release, takes back electron-updater's mark that it has fetched one (#5747).
 * electron-updater never does, so with a newer release staged after another, Restart to update would not wait for the
 * newer one's fetch and would install the one before. Does nothing for an updater without that mark.
 */
export function forgetFetched(updater: object): void {
  if (isMacUpdater(updater)) updater.squirrelDownloadedUpdate = false;
}
