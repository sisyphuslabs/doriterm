import { cn } from "@doriface/ui";
import { useEffect, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import type { DspBlob } from "../session.ts";
import { num, str } from "../props.ts";

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

function useObjectUrl(blob: DspBlob | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (blob === undefined || !IMAGE_TYPES.has(blob.mime)) {
      setUrl(undefined);
      return undefined;
    }
    const made = URL.createObjectURL(new Blob([blob.bytes as Uint8Array<ArrayBuffer>], { type: blob.mime }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

function Zoomed({
  url,
  alt,
  onClose,
}: {
  readonly url: string;
  readonly alt: string;
  readonly onClose: () => void;
}): ReactNode {
  useEffect(() => {
    const close = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-6"
      onClick={onClose}
    >
      <img src={url} alt={alt} className="max-h-[92vh] max-w-[92vw] object-contain" />
    </div>
  );
}

export function Image({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const id = str(p["blob"]);
  const blob = id === undefined ? undefined : surface?.blobs.get(id);
  const url = useObjectUrl(blob);
  const [zoomed, setZoomed] = useState(false);
  const alt = str(p["alt"]) ?? "";
  const ownClick = typeof p["actions"] === "object" && p["actions"] !== null && "click" in p["actions"];
  if (url === undefined) {
    const why = blob === undefined ? "The image data has not arrived" : "Not an image format this view can show";
    return (
      <div
        title={why}
        className="inline-flex max-w-full items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-[13px] text-muted-foreground"
      >
        {alt === "" ? (blob === undefined ? "Image loading" : "Image unavailable") : alt}
      </div>
    );
  }
  return (
    <>
      <img
        src={url}
        alt={alt}
        width={num(p["w"])}
        height={num(p["h"])}
        onClick={ownClick ? undefined : () => setZoomed(true)}
        className={cn(
          "max-h-96 max-w-full rounded-md object-contain ring-1 ring-border",
          !ownClick && "cursor-zoom-in",
        )}
      />
      {zoomed ? <Zoomed url={url} alt={alt} onClose={() => setZoomed(false)} /> : null}
    </>
  );
}
