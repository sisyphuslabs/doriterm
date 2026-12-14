import type { ReactNode } from "react";

/**
 * The header every root tab of the phone shares (Agents, Spaces, Devices): the section's large title on the leading
 * edge and its round actions at the end, so switching tabs never moves the title or the controls (audit F3, F4).
 */
export function PhoneRootHeader({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <header
      data-titlebar
      data-phone-top
      className="flex h-[calc(3.75rem+var(--safe-top))] shrink-0 items-center gap-2 bg-sidebar pt-(--safe-top) pr-4 pl-[var(--titlebar-inset-start,1rem)]"
    >
      <h1 className="flex-1 text-2xl font-bold tracking-tight text-foreground">{title}</h1>
      {children}
    </header>
  );
}
