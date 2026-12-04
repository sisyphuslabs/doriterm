export interface BreadcrumbSegment {
  readonly label: string;
  readonly path: string;
}

export interface FoldedBreadcrumbs {
  /** Leading root segment (`~` or `/`) when shown outside the ellipsis menu; null when absent or folded in. */
  readonly root: BreadcrumbSegment | null;
  /** Whole middle ancestors folded left-to-right into the ellipsis menu (includes root only when `[root, …, current]` still overflows). */
  readonly folded: readonly BreadcrumbSegment[];
  /** Unfolded trailing segments ending in the current folder (never empty when segments is non-empty). */
  readonly tail: readonly BreadcrumbSegment[];
}

export interface ParentFolder {
  readonly folder: string;
  /** The child folder name just left, to select in the parent tree. */
  readonly left: string;
}

/** Collapses repeated slashes and trims trailing slashes while keeping `"/"` and `"~"` intact. */
export function normalizeFolder(folder: string): string {
  const collapsed = folder.replace(/\/+/g, "/");
  if (collapsed === "/" || collapsed === "~") return collapsed;
  const trimmed = collapsed.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

/** Joins a relative tree entry path under a folder root (`"/"`, `"~"`, `"~/a"`, or `"/a/b"`). */
export function underFolder(folder: string, path: string): string {
  const clean = normalizeFolder(folder);
  if (path === "") return clean;
  return clean === "/" ? `/${path}` : `${clean}/${path}`;
}

/** Expands a leading `~` using the first known absolute home path, or leaves `path` untouched while home is unknown. */
export function expandHome(path: string, homes: readonly string[]): string {
  const home = homes[0]?.replace(/\/+$/, "");
  if (home === undefined || home === "" || !home.startsWith("/")) return path;
  if (path === "~") return home;
  return path.startsWith("~/") ? `${home}/${path.slice(2)}` : path;
}

/** Splits `folder` into clickable breadcrumb segments, aliasing any known home prefix to `"~"`. */
export function pathSegments(folder: string, homes: readonly string[]): readonly BreadcrumbSegment[] {
  const clean = normalizeFolder(folder);
  if (clean === "~") return [{ label: "~", path: "~" }];
  if (clean.startsWith("~/")) {
    const parts = clean.slice(2).split("/").filter(Boolean);
    return [
      { label: "~", path: "~" },
      ...parts.map((label, index) => ({ label, path: `~/${parts.slice(0, index + 1).join("/")}` })),
    ];
  }
  for (const rawHome of homes) {
    const home = normalizeFolder(rawHome);
    if (home === "/" || !home.startsWith("/")) continue;
    if (clean === home) return [{ label: "~", path: "~" }];
    if (clean.startsWith(`${home}/`)) {
      const parts = clean
        .slice(home.length + 1)
        .split("/")
        .filter(Boolean);
      return [
        { label: "~", path: "~" },
        ...parts.map((label, index) => ({ label, path: `${home}/${parts.slice(0, index + 1).join("/")}` })),
      ];
    }
  }
  if (clean === "/") return [{ label: "/", path: "/" }];
  if (clean.startsWith("/")) {
    const parts = clean.slice(1).split("/").filter(Boolean);
    return [
      { label: "/", path: "/" },
      ...parts.map((label, index) => ({ label, path: `/${parts.slice(0, index + 1).join("/")}` })),
    ];
  }
  const parts = clean.split("/").filter(Boolean);
  return parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join("/") }));
}

function parentOfAbsolute(clean: string): ParentFolder | null {
  if (clean === "/" || !clean.startsWith("/")) return null;
  const slash = clean.lastIndexOf("/");
  const left = clean.slice(slash + 1);
  if (left === "") return null;
  return { folder: slash === 0 ? "/" : clean.slice(0, slash), left };
}

/** The parent folder and the child name just left (`Alt+ArrowUp`), or null when already at root (or `"~"` with unknown home). */
export function parentFolder(folder: string, homes: readonly string[]): ParentFolder | null {
  const clean = normalizeFolder(folder);
  if (clean === "/") return null;
  if (clean === "~") {
    const home = homes[0];
    return home === undefined ? null : parentOfAbsolute(normalizeFolder(home));
  }
  if (clean.startsWith("~/")) {
    const rest = clean.slice(2);
    const slash = rest.lastIndexOf("/");
    return slash === -1
      ? { folder: "~", left: rest }
      : { folder: `~/${rest.slice(0, slash)}`, left: rest.slice(slash + 1) };
  }
  return parentOfAbsolute(clean);
}

const sum = (values: readonly number[], from: number): number => {
  let total = 0;
  for (let i = from; i < values.length; i += 1) total += values[i] ?? 0;
  return total;
};

/**
 * Fits breadcrumb segments into `availableWidth` by folding whole middle ancestors left-to-right into one ellipsis menu.
 * The current folder (last segment) never folds or truncates.
 */
export function foldBreadcrumbs(
  segments: readonly BreadcrumbSegment[],
  widths: readonly number[],
  sepWidth: number,
  ellipsisWidth: number,
  availableWidth: number,
): FoldedBreadcrumbs {
  const count = segments.length;
  if (count === 0) return { root: null, folded: [], tail: [] };
  const first = segments[0];
  const last = segments[count - 1];
  if (first === undefined || last === undefined) return { root: null, folded: [], tail: [] };
  if (count === 1) return { root: null, folded: [], tail: [first] };
  if (count === 2 || availableWidth <= 0) return { root: first, folded: [], tail: segments.slice(1) };

  const fullWidth = sum(widths, 0) + (count - 1) * sepWidth;
  if (fullWidth <= availableWidth) return { root: first, folded: [], tail: segments.slice(1) };

  const rootWidth = widths[0] ?? 0;
  for (let foldedCount = 1; foldedCount <= count - 2; foldedCount += 1) {
    const tailStart = 1 + foldedCount;
    const separators = count - foldedCount;
    const width = rootWidth + ellipsisWidth + sum(widths, tailStart) + separators * sepWidth;
    if (width <= availableWidth) {
      return {
        root: first,
        folded: segments.slice(1, tailStart),
        tail: segments.slice(tailStart),
      };
    }
  }

  // Even `[root, …, current]` overflows (e.g. a narrow pane with a long current folder): fold root into the ellipsis too.
  return {
    root: null,
    folded: segments.slice(0, count - 1),
    tail: [last],
  };
}
