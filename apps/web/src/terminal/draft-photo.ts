import { attachmentLabels } from "./attachment-labels.ts";
const isHeic = (file: File) => /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export const isDraftPhoto = (file: File) => isHeic(file) || file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);

/** Camera JPEGs and HEICs are always redrawn, even below the size limit. Never fall back to sending GPS metadata. */
export async function draftPhoto(file: File): Promise<File> {
  if (!isDraftPhoto(file)) return file;
  const canvas = document.createElement("canvas");
  try {
    const bitmap = await createImageBitmap(file).catch(async (error: unknown) => {
      if (!isHeic(file)) throw error;
      const { heicTo } = await import("heic-to/csp");
      return heicTo({ blob: file, type: "bitmap" });
    });
    try {
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    } finally {
      bitmap.close();
    }
    const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.87));
    if (jpeg?.type !== "image/jpeg") throw new Error("JPEG unavailable");
    return new File([jpeg], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: jpeg.type });
  } catch {
    throw new Error(attachmentLabels().unreadable);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
