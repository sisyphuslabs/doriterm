export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/** A path as a command operand: quoted, and never read as an option even when it starts with '-'. */
export const pathArg = (path: string): string => quote(path.startsWith("-") ? `./${path}` : path);
