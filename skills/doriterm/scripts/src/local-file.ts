import { DoritermError } from "./errors.ts";

/** The text of a file on this machine; undefined when there is none. */
export const textOfFile = async (path: string): Promise<string | undefined> => {
  try {
    return await Bun.file(path).text();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw new DoritermError(
      "file_unreadable",
      `${path} cannot be read (${String(error)})`,
      "make the file and its folder readable for this user, then call again",
    );
  }
};
