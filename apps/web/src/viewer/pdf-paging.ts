export const clampPage = (page: number, pages: number): number => Math.min(Math.max(1, page), Math.max(1, pages));
