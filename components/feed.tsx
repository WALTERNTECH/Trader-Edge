"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, type Overview } from "./util";

// One live view of the trader's accounts, shared by the shell and every screen. Refreshed every few seconds.

type Toast = { id: number; text: string; err?: boolean };
type Ctx = {
  feed: Overview | null;
  updatedAt: number | null;
  error: string | null;
  refresh: () => Promise<void>;
  toast: (text: string, err?: boolean) => void;
  toasts: Toast[];
};

const FeedCtx = createContext<Ctx | null>(null);

export function FeedProvider({ children }: { children: React.ReactNode }) {
  const [feed, setFeed] = useState<Overview | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const f = await api<Overview>("/api/overview");
      setFeed(f);
      setUpdatedAt(Date.now());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
    }
  }, []);

  const toast = useCallback((text: string, err?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, err }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), err ? 6000 : 3500);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  return <FeedCtx.Provider value={{ feed, updatedAt, error, refresh, toast, toasts }}>{children}</FeedCtx.Provider>;
}

export function useFeed() {
  const c = useContext(FeedCtx);
  if (!c) throw new Error("useFeed outside FeedProvider");
  return c;
}

/** Fetches one API resource for a screen, with reload. */
export function useData<T>(url: string | null, every = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!url) return;
    try {
      setData(await api<T>(url));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [url]);
  useEffect(() => {
    load();
    if (!every) return;
    const t = setInterval(() => document.visibilityState === "visible" && load(), every);
    return () => clearInterval(t);
  }, [load, every]);
  return { data, error, reload: load, setData };
}
