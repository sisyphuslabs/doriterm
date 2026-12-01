/** An image a Markdown file points at, read from the file's machine as an object URL; null when it can't be read. */
export type ReadImage = (path: string) => Promise<string | null>;

export const isMarkdown = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path);

/** A link that leaves the file for the web or mail, opened outside the app; anything else names a file. */
export const isExternal = (href: string): boolean => /^(https?:|mailto:)/i.test(href);

/**
 * The path `href` names, read from the folder of the Markdown file at `file`, as that file's machine spells paths
 * (absolute, or under `~/`). A query or fragment is not part of the file.
 */
export function besideFile(file: string, href: string): string {
  const target = decodeURI(href.replace(/[?#].*$/, ""));
  const absolute = target.startsWith("/");
  const parts = absolute ? [] : file.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  const joined = parts.filter((part) => part !== "").join("/");
  return absolute || file.startsWith("/") ? `/${joined}` : joined;
}
