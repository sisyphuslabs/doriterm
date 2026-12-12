import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserBar } from "./browser-bar.tsx";

const noop = (): void => {};

const classesOf = (markup: string, slot: string): readonly string[] => {
  const match = new RegExp(`data-slot="${slot}"[^>]*?class="([^"]*)"`).exec(markup);
  return (match?.[1] ?? "").split(/\s+/).filter(Boolean);
};

describe("BrowserBar layout contracts (#3552)", () => {
  test("toolbar uses min-h-9 with vertical padding instead of fixed h-9 so 44px coarse controls stay contained", () => {
    const markup = renderToStaticMarkup(
      <BrowserBar
        address="terminal.dori.bot/#mesh"
        via="remote-workstation-alpha"
        live
        loading={false}
        canGoBack
        canGoForward={false}
        onAddress={noop}
        onSubmit={noop}
        onCommand={noop}
      />,
    );
    const barClasses = classesOf(markup, "browser-bar");
    expect(barClasses).toContain("min-h-9");
    expect(barClasses).not.toContain("h-9");
    expect(barClasses).toContain("min-w-0");
    expect(barClasses).toContain("py-1");
    expect(barClasses).toContain("coarse:py-1.5");

    const addressClasses = classesOf(markup, "browser-address");
    expect(addressClasses).toContain("h-(--control-sm)");
    expect(addressClasses).toContain("min-w-0");
    expect(addressClasses).toContain("flex-1");
    expect(markup).toContain("via remote-workstation-alpha");
    expect(markup).toContain("truncate");
  });
});
