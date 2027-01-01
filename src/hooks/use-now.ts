"use client";

import { useCallback, useEffect, useState } from "react";

/** The current time (ms), refreshed on every whole second; `sync` refreshes it at once. Each tick is aimed at the next second so a countdown never drifts. */
export function useNow(): [number, () => void] {
  const [now, setNow] = useState(Date.now);
  const sync = useCallback(() => setNow(Date.now()), []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, 1000 - (Date.now() % 1000));
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  return [now, sync];
}
