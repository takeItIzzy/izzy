import { useCallback, useRef, useState } from 'react';

export type KeyedSubmittingMap = Readonly<Record<string, number>>;

export function markKeySubmitting(map: KeyedSubmittingMap, key: string): KeyedSubmittingMap {
  return { ...map, [key]: (map[key] ?? 0) + 1 };
}

export function unmarkKeySubmitting(map: KeyedSubmittingMap, key: string): KeyedSubmittingMap {
  const count = map[key] ?? 0;
  if (count <= 0) return map;
  if (count === 1) {
    const next = { ...map };
    delete next[key];
    return next;
  }
  return { ...map, [key]: count - 1 };
}

export function isKeySubmitting(map: KeyedSubmittingMap, key: string): boolean {
  return (map[key] ?? 0) > 0;
}

export function useKeyedSubmitting(activeKey: string) {
  const [submittingByKey, setSubmittingByKey] = useState<KeyedSubmittingMap>({});
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  const runForKey = useCallback(
    async <T>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
      if (inFlightKeysRef.current.has(key)) return undefined;
      inFlightKeysRef.current.add(key);
      setSubmittingByKey((prev) => markKeySubmitting(prev, key));
      try {
        return await task();
      } finally {
        inFlightKeysRef.current.delete(key);
        setSubmittingByKey((prev) => unmarkKeySubmitting(prev, key));
      }
    },
    [],
  );

  return {
    submitting: isKeySubmitting(submittingByKey, activeKey),
    runForKey,
  };
}
