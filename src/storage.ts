import { useCallback, useEffect, useState } from "react";

const read = <T,>(key: string, fallback: T): T =>
  JSON.parse(localStorage.getItem(key) ?? JSON.stringify(fallback)) as T;

export const readList = (key: string) => read<string[]>(key, []);
export const writeList = (key: string, items: string[]) =>
  localStorage.setItem(key, JSON.stringify(items));

/** A value remembered between launches and shared by all windows. */
function useStored<T>(key: string, empty: T) {
  // One object for the whole life of the component, so that it can be a dependency.
  const [fallback] = useState(empty);
  const [value, setValue] = useState(() => read(key, fallback));

  useEffect(() => {
    // Fires for changes made by the other windows.
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) setValue(read(key, fallback));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, fallback]);

  const change = useCallback(
    (apply: (value: T) => T) => {
      // Based on what is stored, not on this window's copy.
      const next = apply(read(key, fallback));
      localStorage.setItem(key, JSON.stringify(next));
      setValue(next);
    },
    [key, fallback],
  );
  return [value, change] as const;
}

export const useStoredList = (key: string) => useStored<string[]>(key, []);
export const useStoredMap = <T,>(key: string) => useStored<Record<string, T>>(key, {});
