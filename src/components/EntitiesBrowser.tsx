"use client";

import clsx from "clsx";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { ENTITY_TYPES, entityTypeMeta } from "@/lib/entity-types";
import { fetcher } from "@/lib/fetcher";
import type { Entity } from "@/lib/types";
import { EntityForm } from "./EntityView";
import { EntityAvatar, ErrorNote, Skeleton } from "./ui";

export function EntitiesBrowser() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [type, setType] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (type) params.set("type", type);
  const { data, error, isLoading } = useSWR<{ entities: Entity[] }>(
    `/api/entities?${params}`,
    fetcher,
    { keepPreviousData: true },
  );

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Entities</h1>
          <p className="text-sm text-muted">
            Owners behind addresses: curated, discovered from public labels as you browse, or created by you.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={15} /> New entity
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-dim" />
          <input className="input pl-8" placeholder="Filter entities" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button type="button" className={clsx("chip cursor-pointer", !type && "chip-active")} onClick={() => setType("")}>
          All
        </button>
        {ENTITY_TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            className={clsx("chip cursor-pointer", type === t.value && "chip-active")}
            onClick={() => setType(type === t.value ? "" : t.value)}
          >
            <span className="size-1.5 rounded-full" style={{ background: t.color }} />
            {t.label}
          </button>
        ))}
      </div>

      {error ? <ErrorNote>{(error as Error).message}</ErrorNote> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {isLoading && !data
          ? Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-[76px]" />)
          : data?.entities.map((e) => {
              const meta = entityTypeMeta(e.type);
              return (
                <Link
                  key={e.slug}
                  href={`/entity/${e.slug}`}
                  className="panel flex items-center gap-3 p-3.5 transition-colors hover:border-line-2 hover:bg-panel-2"
                >
                  <EntityAvatar name={e.name} type={e.type} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{e.name}</div>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <span style={{ color: meta.color }}>{meta.label}</span>
                      <span className="text-dim">·</span>
                      <span>
                        {e.addressCount ?? 0} address{e.addressCount === 1 ? "" : "es"}
                      </span>
                    </div>
                  </div>
                  {e.source === "user" ? <span className="chip">Yours</span> : null}
                </Link>
              );
            })}
      </div>
      {data && data.entities.length === 0 ? (
        <p className="py-10 text-center text-sm text-dim">No entities match.</p>
      ) : null}

      {creating ? (
        <EntityForm onClose={() => setCreating(false)} onSaved={(e) => router.push(`/entity/${e.slug}`)} />
      ) : null}
    </div>
  );
}
