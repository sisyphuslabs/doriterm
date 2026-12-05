import type { MeshStatus } from "@doriface/protocol";
import { Notice } from "@doriface/ui";
import { logFillingText } from "./log-capacity.ts";

export function LogFillingBanner({ status }: { readonly status: MeshStatus }) {
  const text = logFillingText(status.records?.count);
  if (text === undefined) return null;
  return (
    <div data-mesh-banner="log-filling">
      <Notice tone="warning" title="The mesh log is filling up">
        {text}
      </Notice>
    </div>
  );
}
