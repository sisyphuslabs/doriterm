/** Puts the text on the clipboard; on an insecure origin, which has none, through a field that is selected and copied. */
export function copyText(text: string): void {
  const host =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as { readonly clipboard?: { writeText(value: string): Promise<void> } | undefined });
  if (host?.clipboard !== undefined) {
    void host.clipboard.writeText(text).catch(() => undefined);
    return;
  }
  if (typeof document === "undefined") return;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}
