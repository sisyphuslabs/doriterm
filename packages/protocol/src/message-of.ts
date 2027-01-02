/** What a thrown value says: an error its message, anything else its text. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
