import { NARROW } from "../narrow.ts";

// A phone-wide frame has room for one link, and it keeps Docs: the browser scene points at it and clicks it.
const LINKS = NARROW ? (["Docs"] as const) : (["Ultrawork", "Mass ulw", "Models", "Skills", "Docs"] as const);

/**
 * The page the browser pane shows: omo.dev's own hero as its dev server serves it on localhost, in its look (dark
 * ground, dot field, two-tone headline, one solid button). It is a page inside the app, so it keeps its own colours in
 * both of the landing's themes.
 */
export function SampleSite({
  scrollY = 0,
  pointing = null,
}: {
  readonly scrollY?: number;
  readonly pointing?: string | null;
}) {
  return (
    <div
      className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[#0d0d0c] font-sans text-[#eeeeef]"
      style={{
        backgroundImage: "radial-gradient(rgb(255 255 255 / 0.09) 1px, transparent 1px)",
        backgroundSize: "18px 18px",
      }}
    >
      <nav className="mx-auto mt-4 flex w-[88%] items-center gap-5 rounded-full border border-white/10 bg-[#141412] px-4 py-2 text-[0.6rem] tracking-[0.08em] text-[#a8a49b] uppercase">
        <span className="text-[0.8rem] font-semibold tracking-normal text-[#eeeeef] normal-case">omo</span>
        {LINKS.map((link) => (
          <span
            key={link}
            className={
              link === pointing
                ? "rounded-full bg-[#8fa6e0]/25 px-2 py-0.5 text-[#eeeeef] ring-1 ring-[#8fa6e0]"
                : undefined
            }
          >
            {link}
          </span>
        ))}
        <span className="ml-auto rounded-full bg-[#eeeeef] px-3 py-1 tracking-normal text-[#0d0d0c] normal-case">
          Install
        </span>
      </nav>
      <div className="relative mt-2 min-h-0 flex-1 overflow-hidden">
        <div className="h-full" style={{ transform: `translateY(${-scrollY}px)` }}>
          <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
            <h1
              className={`${NARROW ? "text-[1.9rem]" : "text-[2.6rem]"} leading-[0.98] font-[560] tracking-[-0.04em]`}
            >
              Your tool for real work.
              <br />
              <span className="text-[#8fa6e0]">But it&rsquo;s an agent.</span>
            </h1>
            <p className="max-w-[30rem] text-[0.82rem] leading-relaxed text-[#a8a49b]">
              Turn your tokens into results that matter: research across ten thousand sources, a deck people actually
              get, backends, frontends and code.
            </p>
            <div className="flex gap-2 text-[0.75rem]">
              <span className="rounded-[4px] bg-[#eeeeef] px-4 py-2 font-medium text-[#0d0d0c]">Get started</span>
              <span className="rounded-[4px] border border-white/15 px-4 py-2 text-[#eeeeef]">
                Download for desktop →
              </span>
            </div>
          </div>
          <section className="mx-auto flex w-[80%] flex-col gap-2 pb-6 text-left">
            <h2 className="text-[1.1rem] font-[560] tracking-[-0.02em]">Install</h2>
            <p className="text-[0.75rem] leading-relaxed text-[#a8a49b]">
              One command on macOS, Linux or Windows, then type your first prompt.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
