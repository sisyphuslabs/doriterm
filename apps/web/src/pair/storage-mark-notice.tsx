import { Notice } from "@doriface/ui";
import { isIos } from "../device/install.ts";
import type { StorageMark } from "../storage/storage-mark.ts";

const UNTOUCHED = "Your machines and their terminals are untouched.";

/**
 * What Join a mesh says about an empty launch whose marker was there (#3114, #3159). Each case names its one next step:
 * an app whose data is gone joins again, such a Safari tab is steered to the Home Screen app (Safari clears a site's
 * storage after 7 days without use; a Home Screen app keeps its own), a pairing Doriterm dropped itself says so, and a
 * sibling container says nothing here was lost. A cause is named only when the app has seen it.
 */
export function StorageMarkNotice({ mark }: { readonly mark: StorageMark }) {
  switch (mark.kind) {
    case "new":
      return null;
    case "cleared":
      return <ClearedStorage mark={mark} />;
    case "removed":
      return <RemovedPairing />;
    case "sibling":
      return (
        <div data-storage-mark={`sibling-${mark.from}`}>
          <Notice
            tone="info"
            title={mark.from === "tab" ? "This app joins on its own" : "Your Home Screen app is joined"}
          >
            {mark.from === "tab"
              ? "An app on the Home Screen keeps its storage apart from the browser tab it was added from, so the tab's pairing does not carry over; nothing was cleared. Open or paste an invite below to join this app once."
              : "This browser tab keeps its storage apart from the Doriterm app on your Home Screen, which stays joined. Open Doriterm from the Home Screen instead; nothing was cleared."}
          </Notice>
        </div>
      );
  }
}

/** Paired before, and the pairing is gone with the storage it was in. Who cleared that, nobody here saw (#5238). */
function ClearedStorage({ mark }: { readonly mark: Extract<StorageMark, { kind: "cleared" }> }) {
  const app = mark.container === "app";
  const gone = `This ${app ? "app" : "site"} was paired before. Its saved data is no longer here, and with it the key that joined your mesh.`;
  const safariTab = mark.container === "tab" && isIos();
  return (
    <div data-storage-mark={mark.container === null ? "cleared" : `cleared-${mark.container}`}>
      <Notice tone="warning" title="This device's pairing is gone">
        {gone} {app && mark.kept === "kept" ? "The browser had agreed to keep that data. " : ""}Doriterm can't tell why.{" "}
        {safariTab
          ? "Safari can remove a website's data when it goes 7 days without use. Add Doriterm to the Home Screen (Share, then Add to Home Screen) and join there once: the app keeps its own storage."
          : "It starts as a new device: open or paste an invite below to join again."}{" "}
        {UNTOUCHED}
      </Notice>
    </div>
  );
}

function RemovedPairing() {
  return (
    <div data-storage-mark="removed">
      <Notice tone="warning" title="Doriterm removed this device's pairing">
        The key that joined your mesh was missing from this device, and the pairing can't work without it. Why the key
        was missing is not known. It starts as a new device: open or paste an invite below to join again. {UNTOUCHED}
      </Notice>
    </div>
  );
}
