import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/**
 * Tracks whether a scrollable architectural drawer has additional content below
 * its visible fold so a subtle bottom scroll-fade indicator can prevent abrupt
 * visual clipping of swatches and rows.
 */
export function useScrollBottomFade<T extends HTMLElement>(
  dependencyKey?: string | number | boolean,
): {
  readonly scrollRef: RefObject<T | null>;
  readonly showBottomFade: boolean;
  readonly updateScrollFade: () => void;
} {
  const scrollRef = useRef<T | null>(null);
  const [showBottomFade, setShowBottomFade] = useState(false);

  const updateScrollFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      setShowBottomFade(false);
      return;
    }
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowBottomFade(remaining > 10);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }

    updateScrollFade();

    const handleScroll = () => updateScrollFade();
    el.addEventListener('scroll', handleScroll, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateScrollFade());
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      observer?.disconnect();
    };
  }, [updateScrollFade, dependencyKey]);

  return { scrollRef, showBottomFade, updateScrollFade };
}
