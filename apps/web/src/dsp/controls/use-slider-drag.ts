import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import {
  type SliderSpec,
  parseSliderValue,
  sameSliderValues,
  sliderEventValue,
  snapSliderValue,
} from "./slider-values.ts";

/** The lower and the upper value; the same one twice without a range. */
type Values = readonly [number, number];

interface SliderDrag {
  thumb: 0 | 1;
  readonly from: Values;
}

function moveThumb(range: boolean, values: Values, thumb: 0 | 1, target: number): Values {
  if (!range) return [target, target];
  return thumb === 0 ? [Math.min(target, values[1]), values[1]] : [values[0], Math.max(target, values[0])];
}

function nearestThumb(max: number, values: Values, target: number): 0 | 1 {
  const lowDistance = Math.abs(target - values[0]);
  const highDistance = Math.abs(target - values[1]);
  if (lowDistance < highDistance) return 0;
  return highDistance < lowDistance || target > values[1] || values[1] < max ? 1 : 0;
}

export interface SliderDragging {
  readonly shown: Values;
  /** The thumb held now. */
  readonly dragging: 0 | 1 | null;
  /** What the pointer's place is measured against. */
  readonly railRef: RefObject<HTMLDivElement | null>;
  readonly onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  readonly release: () => void;
}

/** What a slider shows while a pointer moves it, and what it tells the program. */
export function useSliderDrag(id: string, spec: SliderSpec, value: unknown): SliderDragging {
  const surface = useSurface();
  const parsed = parseSliderValue(value, spec.min, spec.max, spec.step, spec.decimals);
  const [asked, ask] = useAsked<Values>({ range: spec.range, values: parsed.values, disabled: spec.disabled });
  const [dragging, setDragging] = useState<0 | 1 | null>(null);
  const dragRef = useRef<SliderDrag | null>(null);
  const localRef = useRef<Values | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!spec.disabled) return;
    dragRef.current = null;
    localRef.current = null;
    setDragging(null);
  }, [spec.disabled]);

  const raw = asked ?? parsed.values;
  const first = snapSliderValue(raw[0], spec.min, spec.max, spec.step, spec.decimals);
  const second = spec.range ? snapSliderValue(raw[1], spec.min, spec.max, spec.step, spec.decimals) : first;
  const shown: Values = first <= second ? [first, second] : [second, first];

  const valueAt = (clientX: number): number | null => {
    const rail = railRef.current;
    if (rail === null) return null;
    const rect = rail.getBoundingClientRect();
    const fraction = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
    return snapSliderValue(spec.min + fraction * (spec.max - spec.min), spec.min, spec.max, spec.step, spec.decimals);
  };

  const sendInput = (values: Values): void => {
    if (surface === null || spec.disabled || !spec.input) return;
    surface.send({ ev: "input", id, value: sliderEventValue(spec.range, values) });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (surface === null || spec.disabled) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = shown;
    const thumb: 0 | 1 = spec.range ? nearestThumb(spec.max, values, target) : 0;
    dragRef.current = { thumb, from: values };
    const next = moveThumb(spec.range, values, thumb, target);
    localRef.current = next;
    if (!sameSliderValues(next, values)) ask(next);
    setDragging(thumb);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A synthetic pointer id has no capture; the drag still works while the pointer stays over the track.
    }
    if (!sameSliderValues(next, values)) sendInput(next);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (spec.disabled) return;
    const drag = dragRef.current;
    if (drag === null) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = localRef.current ?? shown;
    if (spec.range && values[0] === values[1] && target !== values[0]) {
      drag.thumb = target > values[1] ? 1 : 0;
    }
    const next = moveThumb(spec.range, values, drag.thumb, target);
    if (sameSliderValues(next, values)) return;
    localRef.current = next;
    ask(next);
    sendInput(next);
  };

  const release = (): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    dragRef.current = null;
    setDragging(null);
    const values = localRef.current ?? shown;
    localRef.current = null;
    if (surface === null || spec.disabled) return;
    if (!sameSliderValues(values, drag.from)) {
      surface.send({ ev: "change", id, value: sliderEventValue(spec.range, values) });
    }
  };

  return { shown, dragging, railRef, onPointerDown, onPointerMove, release };
}
