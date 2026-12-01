import { useRef, useState, type PointerEvent } from "react";

/** How far a card must travel to count as a swipe. */
export const SWIPE_PX = 90;
/** Movement under this is a tap or a scroll, not the start of a swipe. */
const START_PX = 8;

/**
 * A card that follows the finger sideways (phones; a mouse drag works too):
 * past `threshold` it calls `onRight` / `onLeft`, else it springs back.
 * Vertical moves stay page scrolls (pair with `touch-pan-y`). The pointer is
 * captured so the swipe keeps going when the finger leaves the card, and a
 * press on a link or button inside is left to that link or button.
 */
export function useSwipe({
  onLeft,
  onRight,
  enabled = true,
  threshold = SWIPE_PX,
}: {
  onLeft?: () => void;
  onRight?: () => void;
  enabled?: boolean;
  threshold?: number;
}) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const sideways = useRef(false);

  const reset = () => {
    start.current = null;
    sideways.current = false;
    setDx(0);
  };

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      if ((e.target as HTMLElement).closest?.("a, button, input, select, textarea")) return;
      start.current = { x: e.clientX, y: e.clientY };
      sideways.current = false;
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Not every browser (or test DOM) can capture: the swipe still works.
      }
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!start.current) return;
      const x = e.clientX - start.current.x;
      const y = e.clientY - start.current.y;
      if (!sideways.current && Math.abs(x) > START_PX && Math.abs(x) > Math.abs(y)) sideways.current = true;
      if (sideways.current) setDx(x);
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      if (!start.current) return;
      // From the event itself: a fast flick may end before a render.
      const x = e.clientX - start.current.x;
      const went = sideways.current || Math.abs(x) > threshold;
      reset();
      if (!went) return;
      if (x > threshold) onRight?.();
      else if (x < -threshold) onLeft?.();
    },
    onPointerCancel: reset,
    onDragStart(e: { preventDefault: () => void }) {
      if (enabled) e.preventDefault();
    },
  };

  return {
    dx,
    /** Moving with the finger now (no spring animation while it does). */
    dragging: dx !== 0,
    handlers: enabled ? handlers : {},
    style: enabled && dx ? { transform: `translateX(${dx}px) rotate(${dx / 30}deg)` } : undefined,
  };
}
