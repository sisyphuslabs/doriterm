/**
 * What the page needs to tell a file already on this computer from one it must send (#3224): where a dropped or pasted
 * file is on disk, and which hc core runs here, so a terminal of that same core is handed the path instead of bytes.
 */
export const LocalFilesChannel = {
  core: "doriface:local-core",
} as const;

export interface LocalFilesBridge {
  /** The file's path on this computer; "" for one no file on disk backs (a screenshot, a browser-made image). */
  pathForFile(file: File): string;
  /** This computer's hc core id; null while no hc answers here. */
  localCore(): Promise<string | null>;
}
