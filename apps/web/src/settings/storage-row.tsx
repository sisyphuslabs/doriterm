import { rowReachClass } from "../appearance/row-classes.ts";
import { Button, SettingRow } from "@doriface/ui";
import { useState } from "react";
import { isIos } from "../device/install.ts";
import { keepStorage, useStorageKeeping } from "../storage/keep-storage.ts";
import { storageVerdict } from "./storage-verdict.ts";
import { currentContainer } from "../storage/storage-mark.ts";

export function StorageRow() {
  const keeping = useStorageKeeping();
  const [askedAgain, setAskedAgain] = useState(false);
  const verdict = storageVerdict(keeping, currentContainer(), isIos());
  switch (verdict) {
    case null:
      return null;
    case "safari-tab":
      return (
        <div data-storage-verdict={verdict} className={rowReachClass}>
          <SettingRow
            title="Storage"
            description="May be cleared: Safari removes a website's key and pairings after 7 days without use. Add Doriterm to the Home Screen and join there once; the app keeps its own storage."
            control={null}
          />
        </div>
      );
    case "kept":
      return (
        <div data-storage-verdict={verdict} className={rowReachClass}>
          <SettingRow
            title="Storage"
            description="Kept: the browser keeps this app's key and pairings."
            control={null}
          />
        </div>
      );
    case "best-effort":
      return (
        <div data-storage-verdict={verdict} className={rowReachClass}>
          <SettingRow
            inline
            title="Storage"
            description={
              askedAgain
                ? "Still may be cleared: the browser decides this itself and kept its answer. If it clears this app's key and pairings, the app needs pairing again."
                : "May be cleared: the browser can remove this app's key and pairings, and it would then need pairing again."
            }
            control={
              askedAgain ? null : (
                <Button
                  size="sm"
                  onClick={() =>
                    void keepStorage()
                      .finally(() => setAskedAgain(true))
                      .catch(() => undefined)
                  }
                >
                  Ask to keep
                </Button>
              )
            }
          />
        </div>
      );
  }
}
