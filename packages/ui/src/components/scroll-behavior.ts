const MIN_THUMB_PX = 16;
const SCROLL_HIDE_MS = 500;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const roundPx = (value: number): number => Math.round(value * 100) / 100;

interface DragState {
  readonly pointerId: number;
  readonly startY: number;
  readonly startTop: number;
  readonly snap: string | null;
}

function setCapture(el: HTMLElement, id: number, on: boolean): void {
  try {
    if (on) el.setPointerCapture(id);
    else if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  } catch {
    // Synthetic events or released pointers need no capture cleanup.
  }
}

function restoreSnap(vp: HTMLDivElement, snap: string | null): void {
  if (snap === null) return;
  if (snap === "") vp.style.removeProperty("scroll-snap-type");
  else vp.style.scrollSnapType = snap;
}

export function attachBehavior(root: HTMLDivElement, vp: HTMLDivElement, track: HTMLDivElement, thumb: HTMLDivElement) {
  let hovering = false;
  let scrolling = false;
  let canScroll = false;
  let visible = false;
  let thumbH = -1;
  let thumbY = -1;
  let padTop = -1;
  let padBottom = -1;
  let rafId: number | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let drag: DragState | null = null;
  const ac = new AbortController();
  const { signal } = ac;
  const on = <K extends keyof HTMLElementEventMap>(
    el: HTMLElement,
    type: K,
    fn: (ev: HTMLElementEventMap[K]) => void,
  ): void => el.addEventListener(type, fn, { signal });

  const readPadding = (): void => {
    const s = getComputedStyle(track);
    padTop = Number.parseFloat(s.paddingTop) || 0;
    padBottom = Number.parseFloat(s.paddingBottom) || 0;
  };
  const syncTabIndex = (next: boolean): void => {
    if (next === canScroll) return;
    canScroll = next;
    if (next) vp.tabIndex = 0;
    else vp.removeAttribute("tabindex");
  };
  const readMetrics = () => {
    if (padTop < 0) readPadding();
    const { clientHeight, scrollHeight } = vp;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const trackHeight = Math.max(0, (track.clientHeight > 0 ? track.clientHeight : clientHeight) - padTop - padBottom);
    if (maxScroll <= 0 || trackHeight <= 0) return null;
    const baseH = Math.min(trackHeight, Math.max(MIN_THUMB_PX, (trackHeight * clientHeight) / scrollHeight));
    return { scrollHeight, maxScroll, trackHeight, baseH, maxOffset: Math.max(0, trackHeight - baseH) };
  };
  const commit = (): void => {
    const m = readMetrics();
    const nextVisible = m !== null && (hovering || scrolling || drag !== null);
    syncTabIndex(m !== null);
    if (nextVisible !== visible) {
      visible = nextVisible;
      track.toggleAttribute("data-visible", nextVisible);
    }
    if (!nextVisible || m === null) return;
    const top = vp.scrollTop;
    const clamped = clamp(top, 0, m.maxScroll);
    const over = top - clamped;
    const rawH =
      over === 0 ? m.baseH : Math.max(MIN_THUMB_PX, (m.baseH * m.scrollHeight) / (m.scrollHeight + Math.abs(over)));
    const nextH = roundPx(rawH);
    const pos = (clamped / m.maxScroll) * m.maxOffset + (over > 0 ? m.baseH - rawH : 0);
    const nextY = roundPx(clamp(pos, 0, Math.max(0, m.trackHeight - nextH)));
    if (nextH !== thumbH) {
      thumbH = nextH;
      thumb.style.height = `${nextH}px`;
    }
    if (nextY !== thumbY) {
      thumbY = nextY;
      thumb.style.transform = `translate3d(0, ${nextY}px, 0)`;
    }
  };
  const schedule = (): void => {
    rafId ??= requestAnimationFrame(() => {
      rafId = null;
      commit();
    });
  };
  const setHover = (next: boolean): void => {
    if (next === hovering) return;
    hovering = next;
    schedule();
  };
  const beginDrag = (pointerId: number, clientY: number): void => {
    const snapType = getComputedStyle(vp).scrollSnapType;
    const snap = snapType !== "" && snapType !== "none" ? vp.style.scrollSnapType : null;
    if (snap !== null) vp.style.scrollSnapType = "none";
    drag = { pointerId, startY: clientY, startTop: vp.scrollTop, snap };
    setCapture(track, pointerId, true);
    schedule();
  };
  const endDrag = (pointerId?: number): void => {
    if (drag === null || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    const done = drag;
    drag = null;
    restoreSnap(vp, done.snap);
    setCapture(track, done.pointerId, false);
    schedule();
  };

  const ro =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          padTop = -1;
          syncTabIndex(vp.scrollHeight > vp.clientHeight);
          if (hovering || scrolling || drag !== null || visible) schedule();
        });
  const observe = (): void => {
    if (ro === null) return;
    ro.disconnect();
    ro.observe(vp);
    for (const child of vp.children) ro.observe(child);
  };
  const mo = ro && typeof MutationObserver !== "undefined" ? new MutationObserver(observe) : null;
  observe();
  mo?.observe(vp, { childList: true });

  const onScroll = (): void => {
    scrolling = true;
    if (hideTimer !== null) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      scrolling = false;
      schedule();
    }, SCROLL_HIDE_MS);
    schedule();
  };
  const onWheel = (e: WheelEvent): void => {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * vp.clientHeight : e.deltaY;
    if (e.ctrlKey || dy === 0) return;
    const max = vp.scrollHeight - vp.clientHeight;
    if (max <= 0 || (vp.scrollTop <= 0 && dy < 0) || (vp.scrollTop >= max && dy > 0)) return;
    e.preventDefault();
    vp.scrollTop = clamp(vp.scrollTop + dy, 0, max);
  };
  vp.addEventListener("scroll", onScroll, { passive: true, signal });
  track.addEventListener("wheel", onWheel, { passive: false, signal });
  for (const t of ["pointerenter", "pointermove"] as const) {
    root.addEventListener(t, (e) => setHover(e.pointerType !== "touch"), { passive: true, signal });
  }
  root.addEventListener("pointerleave", () => setHover(false), { passive: true, signal });
  on(track, "mousedown", (e) => e.preventDefault());
  on(track, "pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target !== track) return beginDrag(e.pointerId, e.clientY);
    const m = readMetrics();
    if (m === null || m.maxOffset <= 0) return;
    const y = clamp(e.clientY - track.getBoundingClientRect().top - padTop - m.baseH / 2, 0, m.maxOffset);
    vp.scrollTop = (y / m.maxOffset) * m.maxScroll;
    beginDrag(e.pointerId, e.clientY);
  });
  on(track, "pointermove", (e) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    if ((e.buttons & 1) === 0) return endDrag(e.pointerId);
    const m = readMetrics();
    if (m === null || m.maxOffset <= 0) return;
    vp.scrollTop = clamp(drag.startTop + ((e.clientY - drag.startY) / m.maxOffset) * m.maxScroll, 0, m.maxScroll);
    e.preventDefault();
    schedule();
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    on(track, t, (e) => endDrag(e.pointerId));

  return () => {
    ac.abort();
    mo?.disconnect();
    ro?.disconnect();
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (hideTimer !== null) clearTimeout(hideTimer);
    restoreSnap(vp, drag?.snap ?? null);
  };
}
