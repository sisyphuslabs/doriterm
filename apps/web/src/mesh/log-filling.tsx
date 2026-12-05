import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_RECORDS } from "@doriface/mesh";
import type { MeshStatus } from "@doriface/protocol";
import { Notice } from "@doriface/ui";

export function LogFillingBanner({ status }: { readonly status: MeshStatus }) {
  const records = status.records?.count ?? 0;
  if (records <= LOG_WARN_RECORDS || records >= MAX_OPEN_RECORDS) return null;
  return (
    <div data-mesh-banner="log-filling">
      <Notice tone="warning" title="The mesh log is filling up">
        {`It holds ${records} of ${MAX_RECORDS} records. Past ${MAX_OPEN_RECORDS}, only removing a machine still fits.`}
      </Notice>
    </div>
  );
}
