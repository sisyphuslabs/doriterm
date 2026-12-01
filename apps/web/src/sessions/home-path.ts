const HOME = /^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/;

/** A folder as a row shows it: under a standard home root it reads ~/...; the restore itself keeps the full path. */
export const homePath = (folder: string): string => folder.replace(HOME, "~");
