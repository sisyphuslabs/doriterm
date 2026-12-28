/**
 * Raise it with a change to the endpoint that a client would miss on an older one. A worker never
 * moves to a tree of a lower generation, which a client of an older SDK installs; a tree from
 * before this file has none. Read as text from the other tree, so it stays one plain number.
 */
export const TREE_GENERATION = 1;
