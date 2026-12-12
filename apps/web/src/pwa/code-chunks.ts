/** Where the build puts the code viewer's per-language chunks (Shiki's grammars and themes, Pierre's other engines). */
export const CODE_CHUNKS = "assets/code";

/** The cache the service worker keeps those chunks in once a file in their language has opened. */
export const CODE_CHUNK_CACHE = "doriterm-code-chunks";

const CODE_MODULES =
  /\/node_modules\/(?:@shikijs\/(?:langs|themes|engine-oniguruma)|@pierre\/(?:highlights|theme|words)|pele)\//;

/** Pierre's optional engines, loaded only when chosen: a chunk they start holds only what that engine needs. */
const OPTIONAL_ENGINES = /\/node_modules\/@pierre\/diffs\/dist\/highlighter\/backends\/highlights\.js$/;

export interface ChunkModules {
  readonly facadeModuleId: string | null;
  readonly moduleIds: readonly string[];
}

/** A chunk of grammars, themes or optional engines only (shared ones included), which the viewer loads on demand. */
export const isCodeChunk = ({ facadeModuleId, moduleIds }: ChunkModules): boolean =>
  (facadeModuleId !== null && OPTIONAL_ENGINES.test(facadeModuleId)) ||
  (moduleIds.length > 0 && moduleIds.every((id) => CODE_MODULES.test(id)));

export const isCodeChunkUrl = (url: URL): boolean => url.pathname.startsWith(`/${CODE_CHUNKS}/`);
