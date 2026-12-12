/** The panel kinds of the viewers (#3091), named under `doriterm.` as every Doriterm panel is. */
export const VIEWER_MODS = { text: "doriterm.file", image: "doriterm.image", pdf: "doriterm.pdf" } as const;

export type ViewerKind = keyof typeof VIEWER_MODS;

const IMAGES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

const extension = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
};

export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1) || path;

/** Which viewer a file opens in, by its extension; anything not an image or a PDF opens as text. */
export function viewerKind(path: string): ViewerKind {
  const ext = extension(path);
  if (ext === "pdf") return "pdf";
  return IMAGES[ext] === undefined ? "text" : "image";
}

export const imageType = (path: string): string => IMAGES[extension(path)] ?? "application/octet-stream";

const KINDS: readonly ViewerKind[] = ["text", "image", "pdf"];

export const viewerKindOfMod = (mod: string): ViewerKind | null =>
  KINDS.find((kind) => VIEWER_MODS[kind] === mod) ?? null;

/** Text that is binary (a NUL in its first 8 KiB, as git and herdr-app's files mod judge it) is not shown as text. */
export const looksBinary = (data: Uint8Array): boolean => data.subarray(0, 8192).includes(0);

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
