import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeMarqueeRect,
  isMarqueeThresholdMet,
  rectsIntersect,
  type MarqueeRect,
} from '../utils/gridSelectionAndDrag';

export interface UseMarqueeSelectionOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  itemSelector: string;
  getItemId: (el: Element) => string | null;
  /**
   * Called whenever the marquee drag updates or completes with the set of currently
   * intersecting item IDs plus whether Ctrl/Meta/Shift was held at drag start.
   */
  onApplySelection: (ids: string[], additive: boolean, isFinal: boolean) => void;
  enabled?: boolean;
  /**
   * Elements matching this selector will not initiate a marquee drag when clicked directly.
   */
  ignoreClosestSelector?: string;
  /**
   * Optional predicate to decide whether a pointer-down event may start a marquee drag.
   * Defaults to allowing drags on empty space or with Shift/Ctrl/Meta/Alt held, or anywhere
   * not ignored when `allowOnRows` is true.
   */
  allowOnRows?: boolean;
  thresholdPx?: number;
}

export interface MarqueeOverlayState {
  rect: MarqueeRect;
}

/**
 * Reusable click-drag Selection Marquee hook for sidebars, folder trees, tag lists,
 * and virtualized slide strips using the studio's existing marquee geometry helpers.
 */
export function useContainerMarqueeSelection({
  containerRef,
  itemSelector,
  getItemId,
  onApplySelection,
  enabled = true,
  ignoreClosestSelector = 'input, textarea, select, [role="checkbox"]',
  allowOnRows = true,
  thresholdPx = 6,
}: UseMarqueeSelectionOptions): {
  marqueeBox: MarqueeRect | null;
  onContainerMouseDown: (e: React.MouseEvent<HTMLElement>) => void;
} {
  const [marqueeBox, setMarqueeBox] = useState<MarqueeRect | null>(null);
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startScrollTop: number;
    startScrollLeft: number;
    additive: boolean;
    active: boolean;
  } | null>(null);
  const callbacksRef = useRef({ onApplySelection, getItemId });
  callbacksRef.current = { onApplySelection, getItemId };

  const computeHits = useCallback(
    (boxViewport: MarqueeRect): string[] => {
      const container = containerRef.current;
      if (!container) return [];
      const nodes = container.querySelectorAll(itemSelector);
      const hits: string[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        const r = el.getBoundingClientRect();
        if (
          rectsIntersect(boxViewport, {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
          })
        ) {
          const id = callbacksRef.current.getItemId(el);
          if (id) hits.push(id);
        }
      }
      return hits;
    },
    [containerRef, itemSelector]
  );

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const container = containerRef.current;
      if (!drag || !container) return;

      const cRect = container.getBoundingClientRect();
      const startLocalX = drag.startClientX - cRect.left + drag.startScrollLeft;
      const startLocalY = drag.startClientY - cRect.top + drag.startScrollTop;
      const curLocalX = e.clientX - cRect.left + container.scrollLeft;
      const curLocalY = e.clientY - cRect.top + container.scrollTop;

      const localRect = computeMarqueeRect(startLocalX, startLocalY, curLocalX, curLocalY);
      if (!drag.active) {
        if (!isMarqueeThresholdMet(localRect, thresholdPx)) return;
        drag.active = true;
      }

      setMarqueeBox(localRect);

      const viewportRect = computeMarqueeRect(
        drag.startClientX,
        drag.startClientY,
        e.clientX,
        e.clientY
      );
      const hits = computeHits(viewportRect);
      callbacksRef.current.onApplySelection(hits, drag.additive, false);
    };

    const onUp = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (drag.active) {
        const viewportRect = computeMarqueeRect(
          drag.startClientX,
          drag.startClientY,
          e.clientX,
          e.clientY
        );
        const hits = computeHits(viewportRect);
        callbacksRef.current.onApplySelection(hits, drag.additive, true);
        // Suppress accidental click right after completing a marquee drag
        const swallowClick = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener('click', swallowClick, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener('click', swallowClick, { capture: true });
        }, 0);
      }
      setMarqueeBox(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [computeHits, containerRef, thresholdPx]);

  const onContainerMouseDown = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!enabled || e.button !== 0) return;
      const container = containerRef.current;
      if (!container) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Never start marquee on interactive form controls
      if (ignoreClosestSelector && target.closest(ignoreClosestSelector)) return;

      const isEmptySpace = target === container;
      const hasMod = e.shiftKey || e.ctrlKey || e.metaKey || e.altKey;
      if (!isEmptySpace && !allowOnRows && !hasMod) return;

      // Avoid hijacking HTML5 native drag on draggable rows unless clicking empty space or holding modifier
      const draggableParent = target.closest('[draggable="true"]');
      if (draggableParent && !hasMod && !isEmptySpace) return;

      dragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startScrollTop: container.scrollTop,
        startScrollLeft: container.scrollLeft,
        additive: e.ctrlKey || e.metaKey || e.shiftKey,
        active: false,
      };
    },
    [allowOnRows, containerRef, enabled, ignoreClosestSelector]
  );

  return { marqueeBox, onContainerMouseDown };
}

export const MarqueeSelectionBox: React.FC<{ rect: MarqueeRect | null }> = ({ rect }) => {
  if (!rect) return null;
  return (
    <div
      data-testid="marquee-selection-box"
      aria-hidden="true"
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
      className="pointer-events-none absolute z-30 rounded-[3px] border border-[var(--st-accent)] bg-[var(--st-accent)]/15"
    />
  );
};
