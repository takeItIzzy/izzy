import { useEffect, useState, type RefObject } from 'react';

export function useNearViewport(
  ref: RefObject<Element | null>,
  options?: { readonly rootMargin?: string; readonly once?: boolean },
): boolean {
  const rootMargin = options?.rootMargin ?? '300px 0px';
  const once = options?.once ?? true;
  const [isNear, setIsNear] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (once && isNear) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((entry) => entry.isIntersecting);
        if (hit) {
          setIsNear(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setIsNear(false);
        }
      },
      { rootMargin },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [isNear, once, ref, rootMargin]);

  return isNear;
}
