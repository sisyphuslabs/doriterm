import type { ReactNode } from "react";

export function Spinner(): ReactNode {
  return (
    <span
      aria-hidden
      className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

export function StepGlyph({ status }: { readonly status: string | undefined }): ReactNode {
  if (status === "pending" || status === "running") return <Spinner />;
  return status === "error" ? <span className="text-destructive">✕</span> : <span className="text-affirmative">✓</span>;
}
