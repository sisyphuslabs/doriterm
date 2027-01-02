/** The part of a terminal stream that makes its viewer the one whose size the host takes. */
export interface SizedStream {
  resize(cols: number, rows: number): boolean;
  focus(gained: boolean): boolean;
}

export interface GridSize {
  readonly cols: number;
  readonly rows: number;
}

/** What keeps the host from hearing the grid's sizes: a pinch moving, the terminal's box moving (grid-hold.ts). */
export type SizeHold = "pinch" | "move";

/** The view's grid: fitted to its box while `autoResize` is on, or held at a size it is given (wterm's WTerm). */
export interface ViewGrid extends GridSize {
  autoResize: boolean;
  resize(cols: number, rows: number): void;
  fit(): void;
}

/** Fits the grid to its box unless it holds the pty's size. */
export function fitGrid(view: ViewGrid): void {
  if (view.autoResize) view.fit();
}

/**
 * Fits the grid to the view's own box, held or not: the size an attach asks for. The core gives it the pty only when no
 * other viewer is more recently active (viewers.rs `apply_size`), so a phone alone on a terminal sizes it, and one
 * watching a desk's draws at the desk's size again once the answer and the core's size events say so.
 */
function fitOwnBox(view: ViewGrid): void {
  view.autoResize = true;
  view.fit();
}

/**
 * When this view's grid may size the host's pty (redesign D1, as Herdr mobile does). herdr-core makes a viewer the size
 * leader when it types, resizes or gains focus, and an attach with `resumed: true` joins without taking the lead
 * (herdr-core viewers.rs `touch`, `active_at`). So a touch view only watching attaches that way and holds its RESIZE and
 * FOCUS frames: the desk that is typing keeps its columns, and a terminal no other viewer is on takes the phone's own
 * size from its attach (the core's leader is then the phone, active or not). The program draws for the pty's grid, so the watching view
 * draws at that grid too, not one fitted to its own box: a narrower grid wraps the program's rows, and each redraw that
 * goes back up by the program's own row count leaves the wrapped pieces behind (#2819's copies, #2974). Its first
 * input fits the grid to its box again and sends that size and focus ahead of the input, and from then on it sizes the
 * host as any view does.
 *
 * A watching view the core gave its own size (no other viewer is on the terminal, or none more recently active) leads the
 * pty already: it keeps fitting its box and sends each new size, so a box that settles after the attach (the web font
 * arriving, a phone's viewport settling, a rotation, a return from the background) sizes the grid and the pty with no
 * input (#2987). It knows it leads when the pty's size is one it gave the core.
 */
export class HostSize {
  readonly #touch: boolean;
  #watching: boolean;
  #focused = false;
  /** Whether a stream has attached: a focus lost before the first one is nothing its program needs to hear. */
  #joined = false;
  /** This view lost the focus with no stream to tell the core on, so the program still takes it for focused. */
  #lossUntold = false;
  /** The grid's latest size while a hold is on; null when nothing was held. */
  #held: GridSize | null = null;
  #holding = false;
  readonly #holds = new Set<SizeHold>();
  #sent: GridSize | null = null;
  /** The sizes this view gave the core (its attach, then its resizes), the oldest still-unmatched one first. */
  #given: GridSize[] = [];
  /** While watching or following the pty: the pty's size is one this view gave the core, so its own sizes reach it. */
  #leads = false;
  /**
   * A desk view attached with `resumed: true` (a reattach, or a page nobody was using, #4794) and not in use: the core gives it the pty only while no other viewer is
   * more recently active, and every RESIZE is activity to the core (viewers.rs `touch`). So it holds its sizes until it is
   * focused, unless it leads, and the device in use keeps its size (#2390).
   */
  #background = false;
  /** In the background: the grid's latest size the core has not been given, sent with its focus. */
  #unsent: GridSize | null = null;
  /** Last grid seen by this controller, so gaining focus can restore autoResize and refit to its own box (#3594). */
  #view: ViewGrid | null = null;
  /** True while this view has disabled autoResize to match another viewer's pty grid (#2974, #3594). */
  #followingPty = false;
  /** Re-entrancy guard while matching or restoring the view's grid so wterm's onResize does not echo to the host. */
  #matchingPty = false;
  /** Listeners notified synchronously whenever `#followingPty` changes or a followed PTY size updates (#3406). */
  readonly #followListeners = new Set<(following: boolean) => void>();
  /**
   * Listeners told each size the program redraws for: one this view gives the host, or another viewer's that this view's
   * grid takes to follow the pty. Not each refit a hold keeps here.
   */
  readonly #sentListeners = new Set<(grid: GridSize) => void>();

  constructor(deferred: boolean) {
    this.#touch = deferred;
    this.#watching = deferred;
  }

  /** Whether this view was created for a touch pointer (phone, foldable, or tablet). */
  get touch(): boolean {
    return this.#touch;
  }

  /** Whether this view is currently drawing another viewer's PTY grid instead of fitting its own box. */
  get followingPty(): boolean {
    return this.#followingPty;
  }

  /**
   * Subscribes to changes in `#followingPty`. Listeners run synchronously before `fitOwnBox()` restores autoResize
   * so any visual scale on `.term-grid` is cleared before wterm re-measures its box (#3406).
   */
  onFollowingPty(listener: (following: boolean) => void): () => void {
    this.#followListeners.add(listener);
    return () => void this.#followListeners.delete(listener);
  }

  /**
   * Subscribes to each size the program redraws for, as it goes: a size this view gives the host's pty, or another
   * viewer's that this view's grid follows.
   */
  onSent(listener: (grid: GridSize) => void): () => void {
    this.#sentListeners.add(listener);
    return () => void this.#sentListeners.delete(listener);
  }

  #setFollowing(following: boolean): void {
    if (!following && !this.#followingPty) return;
    this.#followingPty = following;
    for (const listener of this.#followListeners) listener(following);
  }

  /** Whether an attach now should join without taking the host's size. */
  attachDeferred(): boolean {
    return this.#watching;
  }

  /** An attach is sent: it asks for the view's own box, which the core gives it unless another viewer leads (D1). */
  asks(view: ViewGrid): GridSize {
    this.#view = view;
    this.#setFollowing(false);
    fitOwnBox(view);
    const asked = { cols: view.cols, rows: view.rows };
    this.#given = [asked];
    this.#leads = false;
    return asked;
  }

  /** Whether this view's sizes wait for the view to be used: while watching or in the background. */
  #deferred(): boolean {
    return this.#watching || this.#background;
  }

  #sizesHost(): boolean {
    return !this.#deferred() || this.#leads;
  }

  #withMatchingPty(run: () => void): void {
    this.#matchingPty = true;
    try {
      run();
    } finally {
      this.#matchingPty = false;
    }
  }

  /** A repaint uses the grid the core painted. Temporary local resizes must never reach the pty. */
  repaintAt(view: ViewGrid, size: GridSize, paint: () => void): void {
    const { cols, rows } = view;
    this.#withMatchingPty(() => {
      view.resize(size.cols, size.rows);
      try {
        paint();
      } finally {
        view.resize(cols, rows);
      }
    });
  }

  #followPty(view: ViewGrid, size: GridSize): void {
    // Another viewer leads now: a fit a hold kept or the background deferred is for a box this grid no longer draws at,
    // and sent at a release it would take the pty back. Gaining focus sends the box's fit as it is then.
    this.#held = null;
    this.#unsent = null;
    view.autoResize = false;
    if (view.cols !== size.cols || view.rows !== size.rows) {
      this.#withMatchingPty(() => view.resize(size.cols, size.rows));
      // The program redraws for the size another viewer gave it, and this grid now draws at that size: the redraw that
      // follows is its answer, as for a size this view sends.
      for (const listener of this.#sentListeners) listener(size);
    }
    this.#setFollowing(true);
  }

  resize(stream: SizedStream | null, cols: number, rows: number): void {
    if (this.#matchingPty) return;
    if (this.#holding) this.#held = { cols, rows };
    else if (this.#sizesHost()) this.#send(stream, { cols, rows });
    else if (this.#background) this.#unsent = { cols, rows };
  }

  /**
   * The core answered an attach with the pty's size. A reattach after a reconnect names whether the view is in use (the
   * focused pane, in a focused window): that one was the active viewer before the drop, and its FOCUS makes it so again,
   * so the core applies its size now. One in the background sends no gained FOCUS, which would report focus-in to its
   * program, and no size while another viewer leads (#2390); a focus it lost while the link was down is told now, since
   * nothing else tells the program (#5148). A page opened behind the window in use names it too (#4794). A fit
   * while the attach was in flight goes as any resize does.
   */
  attached(
    stream: SizedStream,
    view: ViewGrid,
    answer: { readonly asked: GridSize; readonly size: GridSize; readonly reattach: "in use" | "background" | null },
  ): void {
    this.#view = view;
    const own = { cols: view.cols, rows: view.rows };
    this.#background = answer.reattach === "background" && !this.#watching;
    if (answer.reattach === "in use") this.#focused = true;
    this.#unsent = null;
    // The attach that went may be the one sent ahead with the terminal's run, at the last size any view had (#3312): that
    // is the size this view gave the core, not the box asks() fitted, which was never sent. Kept as the box, a fresh
    // terminal's answer read as another viewer's and held the phone at a stale grid, blank rows over its keys.
    this.#given = [answer.asked];
    // Reset #sent to the live pty size so a later hold release never skips sending a size that matches a prior stream (#3594).
    this.#sent = answer.size;
    this.ptySized(stream, view, answer.size, undefined, false);
    if (answer.reattach === "in use") this.focus(stream, true);
    else if (this.#lossUntold) this.focus(stream, false);
    this.#joined = true;
    if (own.cols !== answer.asked.cols || own.rows !== answer.asked.rows) this.resize(stream, own.cols, own.rows);
  }

  /**
   * The page is shown again (another app, the phone unlocked, a page restored from the back-forward cache): the grid
   * fits the box it has now, as any change of the box does, and a view in use gives the program its size again (#2819).
   * A watching view takes nothing back; it sends only a size its fit changed, and only while it leads.
   */
  shown(stream: SizedStream | null, view: ViewGrid): void {
    this.#view = view;
    if (this.#touch && !this.#watching && this.#followingPty) {
      this.#setFollowing(false);
      this.#withMatchingPty(() => fitOwnBox(view));
    } else fitGrid(view);
    if (!this.#watching) this.resize(stream, view.cols, view.rows);
  }

  /**
   * A pinch is moving (the grid refits to each step here, redesign section 7) or the terminal's box is moving (the grid
   * keeps its size, #3459 U5): the host hears none of it until every hold is released.
   */
  hold(by: SizeHold): void {
    this.#holds.add(by);
    this.#holding = true;
  }

  /** That hold is over: once none is left, the size the grid settled on goes to the host once, if it changed. */
  release(stream: SizedStream | null, by: SizeHold): void {
    this.#holds.delete(by);
    if (this.#holds.size > 0) return;
    this.#holding = false;
    const held = this.#held;
    this.#held = null;
    if (held === null) return;
    if (!this.#sizesHost()) {
      if (this.#background) this.#unsent = held;
      return;
    }
    if (held.cols !== this.#sent?.cols || held.rows !== this.#sent.rows) this.#send(stream, held);
  }

  #send(stream: SizedStream | null, grid: GridSize): void {
    if (stream?.resize(grid.cols, grid.rows) !== true) return;
    this.#sent = grid;
    this.#given.push(grid);
    // Forgotten as the core names them (ptySized), however many are on their way; this is for a core that never does.
    if (this.#given.length > 1_000) this.#given = this.#given.slice(-1_000);
    for (const listener of this.#sentListeners) listener(grid);
  }

  /** The size held in the background goes first, so the focus that makes this view active applies it (#2390). */
  #sendUnsent(stream: SizedStream | null): void {
    const unsent = this.#unsent;
    this.#unsent = null;
    if (unsent !== null) this.#send(stream, unsent);
  }

  focus(stream: SizedStream | null, gained: boolean): void {
    this.#focused = gained;
    if (gained && !this.#watching && (this.#background || this.#followingPty)) {
      const wasBackground = this.#background;
      const wasFollowing = this.#followingPty;
      this.#background = false;
      this.#setFollowing(false);
      if (wasFollowing && this.#view !== null) {
        const view = this.#view;
        this.#withMatchingPty(() => fitOwnBox(view));
        const own = { cols: view.cols, rows: view.rows };
        const lastGiven = this.#given.at(-1);
        const needsResize =
          this.#unsent !== null ||
          lastGiven === undefined ||
          own.cols !== lastGiven.cols ||
          own.rows !== lastGiven.rows;
        this.#unsent = null;
        if (needsResize) this.#send(stream, own);
      } else if (wasBackground) {
        this.#sendUnsent(stream);
      }
    }
    if (this.#watching && gained) this.#lossUntold = false;
    else this.#lossUntold = stream?.focus(gained) !== true && !gained && this.#joined;
  }

  /**
   * A press in the terminal is use, as focus is: this view sizes the host again. With the field already focused no focus
   * event says so, and the size says it to the core without telling the program of a focus that never changed (#5153).
   * Without it the press is about to focus the field. A watching view still claims nothing (D1).
   */
  pressed(stream: SizedStream | null): void {
    const view = this.#view;
    if (!this.#focused || this.#watching || view === null) return;
    this.#background = false;
    this.#unsent = null;
    if (this.#followingPty) {
      this.#setFollowing(false);
      this.#withMatchingPty(() => fitOwnBox(view));
    }
    const own = { cols: view.cols, rows: view.rows };
    if (this.#holding) this.#held = own;
    // A size the pty has already is only a sign of use: the program redraws nothing for it.
    else if (own.cols === this.#sent?.cols && own.rows === this.#sent.rows) stream?.resize(own.cols, own.rows);
    else this.#send(stream, own);
  }

  /**
   * The pty's size as the core has it (the attach's answer, then each core RESIZE). A watching view or an unfocused /
   * background desktop pane that gave the core this size leads and follows its own box; any other size belongs to another
   * viewer, which this view draws at so full-width TUI footers never wrap into ghost rows (#2974, #3594). `leads` is the
   * core's own word on a stream with ordered size control (#4098); without it, leading is read from the sizes this view
   * gave. `news` is false for a size that is only read, not one the pty has just changed to: it can be from before this
   * view was used, so a desk view in use does not draw at it (#5562).
   */
  ptySized(stream: SizedStream | null, view: ViewGrid, size: GridSize, leads?: boolean, news = true): void {
    this.#view = view;
    if (stream === null) return;
    this.#sent = size;
    const matched = this.#given.findIndex((given) => given.cols === size.cols && given.rows === size.rows);
    if (this.#touch) {
      // A phone in use draws its own grid while it leads; once another viewer took the size it follows, as one that only
      // watches does, until it is used again (#2976).
      if (!this.#watching && !this.#followingPty && (leads ?? matched >= 0)) return this.#named(matched);
    } else if (!this.#background && this.#focused && !this.#followingPty && (leads ?? (matched >= 0 || !news))) {
      // The view in use keeps its box while the pty has its size. Once another viewer was used, the program draws for that
      // one's grid, and in this one its redraw would write over lines that never reached the history (#5562).
      return this.#named(matched);
    }
    this.#leads = leads ?? matched >= 0;
    // The core may say this view leads at a size it has not given yet (its preference applied on taking control).
    const mine = this.#leads ? Math.max(matched, 0) : matched;
    if (!this.#leads) {
      // The core keeps the last size this view gave it, which it applies again once this view leads.
      this.#given = this.#given.slice(-1);
      this.#followPty(view, size);
      return;
    }
    // Sizes sent before this one are behind the core now.
    this.#given = this.#given.slice(mine);
    const wasFollowing = this.#followingPty;
    this.#setFollowing(false);
    if (this.#watching) {
      fitOwnBox(view);
      return;
    }
    if (wasFollowing) {
      this.#withMatchingPty(() => fitOwnBox(view));
      if (view.cols !== size.cols || view.rows !== size.rows) {
        this.#unsent = null;
        this.#send(stream, { cols: view.cols, rows: view.rows });
        return;
      }
    }
    if (this.#background) this.#sendUnsent(stream);
  }

  /** The core named one of the sizes this view gave: those sent before it are behind the core now. */
  #named(matched: number): void {
    if (matched > 0) this.#given = this.#given.slice(matched);
  }

  /** Called before each person's input is sent: the first one makes this view the one in use. */
  inputStarts(stream: SizedStream | null, view: ViewGrid): void {
    this.#view = view;
    if (this.#watching) {
      this.#setFollowing(false);
      // Fitted while still watching, so the grid's own resize is not sent ahead of the size below.
      fitOwnBox(view);
      this.#watching = false;
      this.#send(stream, this.#held ?? { cols: view.cols, rows: view.rows });
      if (this.#focused) stream?.focus(true);
      return;
    }
    if (this.#followingPty) {
      this.#setFollowing(false);
      this.#background = false;
      this.#unsent = null;
      this.#withMatchingPty(() => fitOwnBox(view));
      this.#send(stream, this.#held ?? { cols: view.cols, rows: view.rows });
    }
  }
}
