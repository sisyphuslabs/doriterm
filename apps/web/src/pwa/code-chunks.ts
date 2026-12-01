/** Where the build puts the code viewer's per-language chunks (Shiki's grammars and themes, Pierre's other engines). */
export const CODE_CHUNKS = "assets/code";

/** The cache the service worker keeps those chunks in once a file in their language has opened. */
export const CODE_CHUNK_CACHE = "doriterm-code-chunks";

const CODE_MODULES = /\/node_modules\/(?:@shikijs\/(?:langs|themes|engine-oniguruma)|@pierre\/(?:highlights|theme))\//;

/** A chunk that holds one grammar, theme or engine the viewer loads on demand (by the module it was split from). */
export const isCodeChunk = (facade: string | null | undefined): boolean =>
  facade !== null && facade !== undefined && CODE_MODULES.test(facade);

export const isCodeChunkUrl = (url: URL): boolean => url.pathname.startsWith(`/${CODE_CHUNKS}/`);
