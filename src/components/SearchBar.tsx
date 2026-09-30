"use client";

import clsx from "clsx";
import { ArrowUpRight, Search, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import type { SearchResult } from "@/lib/services/search";
import { fetcher } from "@/lib/fetcher";
import { isAddressLike, isTxHashLike } from "@/lib/format";
import { EntityAvatar, Spinner } from "./ui";
import type { EntityType } from "@/lib/types";

const KIND_LABEL: Record<SearchResult["kind"], string> = {
  entity: "Entity",
  label: "Address",
  address: "Address",
  ens: "ENS",
  token: "Token",
  tx: "Tx",
};

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function SearchBar({ size = "md", autoFocus }: { size?: "md" | "lg"; autoFocus?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounced = useDebounced(q.trim(), 250);

  const { data, isLoading } = useSWR<{ results: SearchResult[] }>(
    debounced.length >= 2 ? `/api/search?q=${encodeURIComponent(debounced)}` : null,
    fetcher,
    { keepPreviousData: true },
  );
  const results = debounced.length >= 2 ? (data?.results ?? []) : [];
  // Free-text questions can go to the AI analyst (last row of the dropdown).
  const canAsk = q.trim().length >= 3 && !isAddressLike(q) && !isTxHashLike(q);
  const rowCount = results.length + (canAsk ? 1 : 0);

  // "/" focuses the search from anywhere, like most explorers.
  useEffect(() => {
    if (size !== "md") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [size]);

  function ask() {
    router.push(`/ask?q=${encodeURIComponent(q.trim())}`);
    setOpen(false);
    setQ("");
    inputRef.current?.blur();
  }

  function go(result: SearchResult | undefined) {
    const trimmed = q.trim();
    if (!result && canAsk && active === results.length) {
      ask();
      return;
    }
    if (!result && isAddressLike(trimmed)) {
      router.push(`/address/${trimmed}`);
    } else if (result?.external) {
      window.open(result.href, "_blank", "noopener");
    } else if (result) {
      router.push(result.href);
    } else {
      return;
    }
    setOpen(false);
    setQ("");
    inputRef.current?.blur();
  }

  return (
    <div className="relative w-full">
      <div
        className={clsx(
          "flex items-center gap-2 rounded-lg border border-line-2 bg-panel-2 px-3 transition-colors focus-within:border-accent",
          size === "lg" ? "h-13 text-base" : "h-9 text-sm",
        )}
      >
        <Search size={size === "lg" ? 18 : 15} className="shrink-0 text-dim" />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, rowCount - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              go(results[active]);
            } else if (e.key === "Escape") {
              inputRef.current?.blur();
            }
          }}
          placeholder="Search address, ENS, entity, label or tx hash"
          className="min-w-0 flex-1 bg-transparent text-fg placeholder:text-dim focus:outline-none"
          spellCheck={false}
        />
        {isLoading ? <Spinner /> : size === "md" ? <kbd className="chip hidden px-1.5 py-0 font-mono sm:inline-flex">/</kbd> : null}
      </div>

      {open && debounced.length >= 2 && (
        <div className="panel absolute top-full right-0 left-0 z-40 mt-1 max-h-[60vh] overflow-y-auto py-1 shadow-2xl shadow-black/60">
          {results.length === 0 && !isLoading && !canAsk ? (
            <div className="px-3 py-3 text-sm text-dim">
              {isAddressLike(debounced) ? "Press Enter to open this address" : "No matches"}
            </div>
          ) : null}
          {results.map((r, i) => (
            <button
              key={`${r.kind}:${r.href}`}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(r)}
              onMouseEnter={() => setActive(i)}
              className={clsx(
                "flex w-full items-center gap-3 px-3 py-2 text-left",
                i === active && "bg-panel-3",
              )}
            >
              <EntityAvatar name={r.title} type={(r.entityType as EntityType) ?? null} size={22} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-fg">{r.title}</span>
                {r.subtitle ? (
                  <span className="block truncate font-mono text-[11px] text-dim">{r.subtitle}</span>
                ) : null}
              </span>
              <span className="chip shrink-0">
                {KIND_LABEL[r.kind]}
                {r.external ? <ArrowUpRight size={11} /> : null}
              </span>
            </button>
          ))}
          {canAsk ? (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={ask}
              onMouseEnter={() => setActive(results.length)}
              className={clsx(
                "flex w-full items-center gap-3 border-t border-line px-3 py-2 text-left",
                active === results.length && "bg-panel-3",
              )}
            >
              <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-accent/15">
                <Sparkles size={12} className="text-accent" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                Ask AI: <span className="text-muted">{q.trim()}</span>
              </span>
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
