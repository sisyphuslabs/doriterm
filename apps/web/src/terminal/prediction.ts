import { DisplayGate, sendInterval } from "./prediction-display.ts";
import { type PredictionSource, readInput, suppressedBy } from "./prediction-rules.ts";
import { type EchoRoundTrip, EchoRtt, expiryMs } from "./prediction-timing.ts";
import {
  type CursorPosition,
  type PredictedCell,
  type Prediction,
  shows,
  movedBack,
  published,
  skippedBy,
  wrapBehind,
  DrawnCells,
  blanksAbove,
} from "./predicted-cell.ts";
import type { PredictorSources, Verdict } from "./predictor-io.ts";

/** Keys whose predictions expired while the host was silent on them; they were sent, so their echoes may still come. */
interface Late {
  readonly keys: readonly Prediction[];
  /** When they expired, or when the host last answered one of them. */
  readonly since: number;
}

/**
 * mosh's predictive local echo (design note D1-D4) as a pure model over a read-only screen. Predictions never enter
 * the terminal model; they are cells for an overlay to draw, and only once their epoch is confirmed (one of its keys
 * echoed). A key the predictor refuses but the program receives starts a new epoch (P9). A prediction is judged
 * the way mosh judges it against `late_ack` (terminaloverlay.cc:86-111), with the one substitute the protocol allows:
 * the cell showing its text confirms it; it is wrong only when a key sent after it has been confirmed (the program
 * answers keys in order, so it has answered this one) and the cell still does not show it; and otherwise only expiry
 * ends it. Time alone never marks a prediction wrong: a late echo means "not yet known", as in mosh (design note D2).
 */
export class Predictor {
  readonly #sources: PredictorSources;
  readonly #rtt = new EchoRtt();
  readonly #gate = new DisplayGate();
  #predictions: readonly Prediction[] = [];
  #epoch = 1;
  #confirmedEpoch = 0;
  #seq = 0;
  /** The latest key, by `seq`, whose echo has confirmed it: every earlier key has been answered. */
  #answeredSeq = -1;
  /** Where the next prediction goes while keys are outstanding; null means the real cursor. */
  #cursor: CursorPosition | null = null;
  /**
   * While these are unanswered the real cursor is behind the keys sent, so predictions go on from the predicted one
   * (#5727). They are neither drawn nor judged until every key here shows: only then is that cursor known to be right.
   */
  #late: Late | null = null;
  #sentAt = Number.NEGATIVE_INFINITY;
  #wroteAt = Number.NEGATIVE_INFINITY;
  /** Last real cursor while waiting for predictions made before an unmodelled key, not our own wrap. */
  #beforeMove: { readonly cursor: CursorPosition; readonly seq: number } | null = null;
  #altScreen = false;
  #scrolledAway = false;
  readonly #drawn = new DrawnCells();

  constructor(sources: PredictorSources) {
    this.#sources = sources;
  }

  /**
   * One input on its way to the program: sent now, or queued and sent in order later. Never changes what is sent; only
   * decides what is drawn meanwhile. Input that will never reach the program must not be passed here.
   */
  typed(input: string | Uint8Array, source: PredictionSource): Verdict {
    const { screen } = this.#sources;
    const shape = readInput(input);
    this.#giveUpLate();
    this.#sentAt = this.#sources.now();
    const at = this.#cursor ?? screen.cursor();
    const last = this.#predictions.at(-1);
    const width = shape.kind === "grapheme" && shape.codepoints === 1 ? this.#sources.widthOf(shape.text) : undefined;
    const row = suppressedBy({
      source,
      observe: this.#sources.observe === true,
      linkReady: this.#sources.linkReady(),
      composing: this.#sources.composing(),
      altScreen: screen.altScreen(),
      input: shape,
      canPop: last !== undefined && last.row === at.row && last.col + last.width === at.col,
      width,
      col: at.col,
      cols: screen.cols(),
    });
    if (row !== null) {
      // P9: a refused key that reaches the program starts a new epoch, as mosh does on CR and on any key it does not
      // model (become_tentative, terminaloverlay.cc:798-824). Where its effect leaves the cursor is unknown, so the
      // keys after it are predicted silently until one of THEM is echoed; predictions made before it stay, and are
      // confirmed by their own echoes. Enter is the case that matters most: a drawn prediction can stay up to its
      // expiry, and the one input where any such window is unacceptable is a password, since the line just submitted
      // may be the command that turns echo off and asks for one. Losing the drawn prediction on type-Enter-type is the
      // price, a missing nicety against a credential character on screen. This deliberately departs from the first
      // draft of docs/design/remote-input-feel.md D3, which showed that key and called it mosh's residual; it is not
      // mosh's. If code and note disagree again, correct the note rather than let them silently diverge.
      if (row.tentative) {
        this.#epoch += 1;
        if (last !== undefined) this.#beforeMove = { cursor: screen.cursor(), seq: last.seq };
      }
      return { kind: "refused", rule: row.rule };
    }
    if (shape.kind === "grapheme") {
      return { kind: "predicted", cell: published(this.#predict(shape.text, width === 2 ? 2 : 1, at)) };
    }
    // P1 refuses both before this line; reaching it means the table no longer does.
    if (shape.kind === "other" || last === undefined) {
      throw new Error("the prediction table let through input P1 refuses");
    }
    this.#predictions = this.#predictions.slice(0, -1);
    this.#cursor = { row: last.row, col: last.col };
    return { kind: "popped", rule: "P8", cell: published(last) };
  }

  /** After each write into the terminal model: confirm what the host echoed, judge what it has answered otherwise. */
  wrote(): void {
    const { screen } = this.#sources;
    this.#wroteAt = this.#sources.now();
    const altScreen = screen.altScreen();
    const entered = altScreen && !this.#altScreen;
    this.#altScreen = altScreen;
    if (entered) this.#drop(0, "alt-screen");
    else this.#cull(this.#sources.now());
    // The last echo and the next prompt can arrive in one write, and the prompt can stand on the row it stood on before:
    // on the bottom one, which scrolls, and on any other after a `clear` (#3294). Compare real cursors, not the
    // predicted one that normally runs ahead.
    const cursor = screen.cursor();
    const { row, col } = cursor;
    const move = this.#beforeMove;
    const blanks = move === null ? blanksAbove(this.#predictions, row, screen) : 0;
    if (blanks > 0) this.#predictions = this.#predictions.slice(blanks);
    const returned = move?.cursor.row === row && col < move.cursor.col;
    // A wrap can put predictions ahead of the host. Keep them until it catches up or moves above the wrap.
    const waiting = (each: Prediction): boolean => each.wrapFrom !== null && each.wrapFrom <= row && each.row > row;
    if (this.#late?.keys.some((each) => each.row !== row && !waiting(each)) === true) this.#forgetLate();
    const stale = this.#predictions.find(
      (each) => (each.row !== row && !waiting(each)) || (returned && each.seq <= move.seq),
    );
    if (stale !== undefined) this.#drop(Math.min(stale.epoch, this.#confirmedEpoch + 1), "row-left");
    const first = this.#predictions[0];
    this.#beforeMove = move && first && first.seq <= move.seq ? { cursor, seq: move.seq } : null;
    if (this.#predictions.length === 0 && this.#late === null) this.#cursor = null;
  }

  /** On a clock (a frame or a timer): expiry, the glitch trigger and the display triggers advance with time. */
  tick(now: number): void {
    this.#cull(now);
  }

  /** On attach and reattach: nothing predicted survives, and the next epoch starts unconfirmed. */
  reset(): void {
    this.#predictions = [];
    this.#epoch += 1;
    this.#cursor = null;
    this.#late = null;
    this.#beforeMove = null;
    this.#altScreen = this.#sources.screen.altScreen();
  }

  /** The view is scrolled away from the end (P11): predictions are kept and not drawn. */
  setScrolledAway(away: boolean): void {
    this.#scrolledAway = away;
  }

  /** The predictor's echo round trip, once one key has been echoed. */
  get roundTrip(): EchoRoundTrip | undefined {
    return this.#rtt.estimate;
  }

  /**
   * A prediction is outstanding. Without one a tick changes nothing more once it has run: `#cull` then only updates the
   * display gate from the round trip, which moves on a confirmation, never with time.
   */
  get pending(): boolean {
    return this.#predictions.length > 0;
  }

  /** Drawn cells are underlined (mosh `flagging`: a slow link, or a glitch). */
  get underlined(): boolean {
    return this.#gate.underlined;
  }

  /** The cells to draw: those of a confirmed epoch, while the display gate is open. The same array until that changes. */
  visible(): readonly PredictedCell[] {
    const open = !this.#scrolledAway && this.#gate.shows(this.#sources.mode?.() ?? "adaptive");
    return this.#drawn.of(this.#predictions, open ? this.#confirmedEpoch : Number.NEGATIVE_INFINITY);
  }

  #predict(text: string, width: 1 | 2, at: CursorPosition): Prediction {
    const { screen } = this.#sources;
    // The last column, as mosh predicts it (terminaloverlay.cc:752-756, 789-795): tentatively, since a program may draw
    // its own wrap mark there or the cursor may already be in the terminal's pending wrap; and the predicted cursor then
    // wraps to the start of the next row, tentatively again. On the last row the screen scrolls instead, which
    // predictions do not follow (mosh: "Don't try to predict scroll"), so the cursor stays on that row.
    const wraps = at.col + width === screen.cols();
    if (wraps) this.#epoch += 1;
    const before = screen.cell(at.row, at.col);
    const last = this.#predictions.at(-1) ?? this.#late?.keys.at(-1);
    const cell: Prediction = {
      row: at.row,
      col: at.col,
      text,
      width,
      epoch: this.#epoch,
      seq: (this.#seq += 1),
      sentAt: this.#sources.now(),
      credit: text.trim() !== "" && !shows(before, text, width),
      wrapFrom: last === undefined ? null : wrapBehind(last, at, screen.cols()),
    };
    this.#predictions = [...this.#predictions, cell];
    this.#cursor = { row: at.row, col: at.col + width };
    if (wraps) {
      this.#epoch += 1;
      this.#cursor = { row: Math.min(at.row + 1, screen.rows() - 1), col: 0 };
    }
    return cell;
  }

  /** mosh's `cull`: confirm what the screen shows, judge what has been answered or has expired, update the triggers. */
  #cull(now: number): void {
    const { screen } = this.#sources;
    const expiry = expiryMs(this.#rtt.estimate);
    if (this.#late !== null) this.#answerLate(this.#late, now, expiry);
    if (this.#late !== null) {
      for (const each of this.#predictions) this.#gate.pending(now - each.sentAt);
      this.#gate.update(sendInterval(this.#rtt.estimate?.srtt), this.#predictions.length > 0);
      return;
    }
    const drawnUpTo = this.#confirmedEpoch;
    const unconfirmed: { readonly each: Prediction; readonly matches: boolean }[] = [];
    for (const each of this.#predictions) {
      const matches = shows(screen.cell(each.row, each.col), each.text, each.width);
      if (matches && each.credit) this.#confirm(each, now);
      else unconfirmed.push({ each, matches });
    }
    const settled = (each: Prediction): boolean => each.seq < this.#answeredSeq || now - each.sentAt >= expiry;
    // A match that proves no echo stays pending, holding the predicted cursor, until it is answered or expires; then
    // it goes without a judgement (mosh: CorrectNoCredit is only reached once acked, terminaloverlay.cc:88-97).
    const waiting = unconfirmed.filter(({ each, matches }) => !(matches && settled(each))).map(({ each }) => each);
    const judged = unconfirmed.find(({ each, matches }) => !matches && settled(each))?.each;
    if (judged !== undefined && judged.seq >= this.#answeredSeq) {
      const sent = unconfirmed.map(({ each }) => each);
      const next = this.#cursor;
      this.#predictions = waiting;
      this.#drop(judged.epoch, "expired", drawnUpTo);
      this.#predictions = [];
      this.#cursor = next;
      this.#late = { keys: sent, since: now };
    } else if (judged !== undefined) {
      this.#predictions = waiting;
      this.#drop(judged.epoch, "incorrect", drawnUpTo);
    } else {
      for (const each of waiting) this.#gate.pending(now - each.sentAt);
      if (waiting.length !== this.#predictions.length) this.#predictions = waiting;
    }
    this.#gate.update(sendInterval(this.#rtt.estimate?.srtt), this.#predictions.length > 0);
  }

  /** Takes the late keys that show now off the list, in the order sent, and adds the ones that expired since. */
  #answerLate({ keys, since }: Late, now: number, expiry: number): void {
    const { screen } = this.#sources;
    const { row, col } = screen.cursor();
    // A key that matched before it was echoed proves nothing by its cell; the cursor past it does.
    const answered = (each: Prediction): boolean =>
      shows(screen.cell(each.row, each.col), each.text, each.width) &&
      (each.credit || row > each.row || (row === each.row && col > each.col));
    const open = keys.findIndex((each) => !answered(each));
    if (open === -1) {
      this.#late = null;
      return;
    }
    const left = [...keys.slice(open), ...this.#predictions];
    const skipped = this.#cursor?.row === row ? skippedBy(left, screen) : 0;
    if (skipped > 0) {
      const back = (left[skipped]?.col ?? 0) - (left[0]?.col ?? 0);
      const moved = left.slice(skipped).map((each) => movedBack(each, back));
      const late = Math.max(0, keys.length - open - skipped);
      this.#predictions = moved.slice(late);
      if (this.#cursor !== null) this.#cursor = { row: this.#cursor.row, col: this.#cursor.col - back };
      this.#late = late === 0 ? null : { keys: moved.slice(0, late), since: now };
      if (this.#late !== null) this.#answerLate(this.#late, now, expiry);
      return;
    }
    const young = this.#predictions.findIndex((each) => now - each.sentAt < expiry);
    const old = young === -1 ? this.#predictions : this.#predictions.slice(0, young);
    if (old.length > 0) this.#predictions = this.#predictions.slice(old.length);
    if (open > 0 || old.length > 0) this.#late = { keys: [...keys.slice(open), ...old], since: open > 0 ? now : since };
  }

  /**
   * A program that does not echo a key leaves it late for good. Once the host has written since, and to a pause in the
   * typing long enough that no key is on its way, the real cursor is where the next key goes.
   */
  #giveUpLate(): void {
    if (this.#late === null) return;
    const from = Math.max(this.#late.since, this.#sentAt);
    if (this.#wroteAt >= from && this.#sources.now() - from >= expiryMs(this.#rtt.estimate)) this.#forgetLate();
  }

  /** The late keys were answered some other way than by their echo, and so were the ones placed after them. */
  #forgetLate(): void {
    this.#late = null;
    this.#predictions = [];
    this.#epoch += 1;
    this.#cursor = null;
  }

  #confirm(prediction: Prediction, now: number): void {
    const latency = now - prediction.sentAt;
    this.#confirmedEpoch = Math.max(this.#confirmedEpoch, prediction.epoch);
    this.#answeredSeq = Math.max(this.#answeredSeq, prediction.seq);
    this.#rtt.sample(latency);
    this.#gate.confirmed(latency, now);
    this.#sources.onEvent?.({ kind: "confirmed", latencyMs: latency });
  }

  /**
   * Drops the predictions of `fromEpoch` and later and becomes tentative: mosh's `kill_epoch` for an undrawn epoch.
   * When a drawn prediction goes with them, everything goes, as mosh's `reset()` does for a confirmed cell. Drawn means
   * drawn before this judgement: an epoch the same write confirmed had nothing on screen yet.
   */
  #drop(
    fromEpoch: number,
    cause: "incorrect" | "expired" | "alt-screen" | "row-left",
    drawnUpTo = this.#confirmedEpoch,
  ): void {
    const drawn = this.#predictions.some((each) => each.epoch <= drawnUpTo && each.epoch >= fromEpoch);
    this.#predictions = drawn ? [] : this.#predictions.filter((each) => each.epoch < fromEpoch);
    this.#epoch += 1;
    this.#cursor = null;
    this.#late = null;
    this.#sources.onEvent?.({ kind: drawn ? "reset" : "killEpoch", cause });
  }
}
