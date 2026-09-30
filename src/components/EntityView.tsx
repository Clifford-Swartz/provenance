"use client";

import clsx from "clsx";
import { BellPlus, ExternalLink, Network, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import type { ChainKey } from "@/lib/chains";
import { ENTITY_TYPES, entityTypeMeta } from "@/lib/entity-types";
import { fetcher, sendJson } from "@/lib/fetcher";
import { formatUsd, shortAddress } from "@/lib/format";
import type { EntityAddress } from "@/lib/labels";
import type { Entity, EntityType, Holding } from "@/lib/types";
import { AnalystChat } from "./ai/AnalystChat";
import { AlertForm } from "./AlertForm";
import { ChainBreakdown, HoldingsTable } from "./HoldingsTable";
import { TransfersPanel } from "./TransfersPanel";
import { CopyButton, EntityAvatar, ErrorNote, Field, Modal, PartialNote, Skeleton, Spinner } from "./ui";

interface Portfolio {
  totalUsd: number;
  holdings: Holding[];
  chains: { chain: ChainKey; usd: number }[];
  addresses: { address: string; totalUsd: number }[];
  errors: ChainKey[];
}

const TABS = ["Transfers", "Holdings", "Addresses", "AI Analyst"] as const;
type Tab = (typeof TABS)[number];
/** Matches the cap the entity transfers API applies. */
const TRANSFER_ADDRESS_CAP = 8;
const PORTFOLIO_ADDRESS_CAP = 8;

const SOURCE_LABEL = { user: "You", seed: "Curated", blockscout: "Public labels" } as const;

export function EntityView({ entity: initial, addresses: initialAddresses }: { entity: Entity; addresses: EntityAddress[] }) {
  const router = useRouter();
  const { data, mutate } = useSWR<{ entity: Entity; addresses: EntityAddress[] }>(
    `/api/entities/${initial.slug}`,
    fetcher,
    { fallbackData: { entity: initial, addresses: initialAddresses }, revalidateOnMount: false },
  );
  const entity = data?.entity ?? initial;
  const addresses = data?.addresses ?? initialAddresses;

  const [tab, setTab] = useState<Tab>("Transfers");
  const [visited, setVisited] = useState<Set<Tab>>(new Set(["Transfers"]));
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [alerting, setAlerting] = useState(false);

  const { data: portfolio, error: portfolioError } = useSWR<Portfolio>(
    addresses.length ? `/api/entities/${entity.slug}/portfolio` : null,
    fetcher,
    { revalidateOnFocus: false },
  );

  const meta = entityTypeMeta(entity.type);
  const focal = addresses.slice(0, TRANSFER_ADDRESS_CAP).map((a) => a.address);
  const usdByAddress = new Map(portfolio?.addresses.map((a) => [a.address.toLowerCase(), a.totalUsd]));

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-5">
      <section className="panel p-5">
        <div className="flex flex-wrap items-start gap-4">
          <EntityAvatar name={entity.name} type={entity.type} size={56} />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">{entity.name}</h1>
              <span className="chip" style={{ color: meta.color, borderColor: `${meta.color}55` }}>
                {meta.label}
              </span>
              <span className="text-[11px] text-dim">via {SOURCE_LABEL[entity.source]}</span>
            </div>
            {entity.description ? <p className="max-w-3xl text-sm text-muted">{entity.description}</p> : null}
            <div className="flex flex-wrap gap-3 text-sm">
              {entity.website ? (
                <a href={entity.website} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-accent hover:underline">
                  {entity.website.replace(/^https?:\/\//, "")} <ExternalLink size={12} />
                </a>
              ) : null}
              {entity.twitter ? (
                <a href={`https://x.com/${entity.twitter}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-accent hover:underline">
                  @{entity.twitter} <ExternalLink size={12} />
                </a>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              <Pencil size={14} /> Edit
            </button>
            <button type="button" className="btn" onClick={() => setAlerting(true)} disabled={!addresses.length}>
              <BellPlus size={14} /> Alert
            </button>
            <Link href={`/visualizer?entity=${entity.slug}`} className={clsx("btn btn-primary", !addresses.length && "pointer-events-none opacity-50")}>
              <Network size={14} /> Visualize
            </Link>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 md:grid-cols-3">
          <div className="space-y-1">
            <div className="text-[11px] font-medium tracking-wider text-dim uppercase">
              Portfolio value
              {addresses.length > PORTFOLIO_ADDRESS_CAP ? ` (top ${PORTFOLIO_ADDRESS_CAP} addresses)` : ""}
            </div>
            <div className="text-xl font-semibold">
              {portfolio ? formatUsd(portfolio.totalUsd) : portfolioError || !addresses.length ? "—" : <Skeleton className="h-7 w-28" />}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-medium tracking-wider text-dim uppercase">Known addresses</div>
            <div className="text-xl font-semibold">{addresses.length}</div>
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-medium tracking-wider text-dim uppercase">Assets held</div>
            <div className="text-xl font-semibold">
              {portfolio ? portfolio.holdings.filter((h) => !h.token.suspicious && (h.usd ?? 0) >= 1).length : "—"}
            </div>
          </div>
        </div>
        {portfolio && portfolio.totalUsd > 0 ? (
          <div className="mt-4">
            <ChainBreakdown chains={portfolio.chains} />
          </div>
        ) : null}
        {portfolioError ? (
          <div className="mt-4">
            <ErrorNote>Couldn&apos;t load portfolio: {(portfolioError as Error).message}</ErrorNote>
          </div>
        ) : null}
        {portfolio ? <PartialNote chains={portfolio.errors} /> : null}
      </section>

      <div className="flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTab(t);
              setVisited((v) => new Set(v).add(t));
            }}
            className={clsx(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors",
              tab === t ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg",
            )}
          >
            {t === "AI Analyst" ? <Sparkles size={13} className="mr-1.5 inline text-accent" /> : null}
            {t}
            {t === "Addresses" ? <span className="ml-1.5 text-xs text-dim">{addresses.length}</span> : null}
          </button>
        ))}
      </div>

      <div className={tab === "Transfers" ? "" : "hidden"}>
        {addresses.length ? (
          <TransfersPanel
            key={focal.join(",")}
            endpoint={`/api/entities/${entity.slug}/transfers`}
            focal={focal}
            title={addresses.length > TRANSFER_ADDRESS_CAP ? `Transfers (top ${TRANSFER_ADDRESS_CAP} addresses)` : "Transfers"}
          />
        ) : (
          <section className="panel px-4 py-10 text-center text-sm text-dim">
            No addresses are attributed to this entity yet.{" "}
            <button type="button" className="text-accent hover:underline" onClick={() => setAdding(true)}>
              Add one
            </button>
          </section>
        )}
      </div>

      {visited.has("Holdings") ? (
        <div className={tab === "Holdings" ? "" : "hidden"}>
          {portfolio ? (
            <HoldingsTable holdings={portfolio.holdings} />
          ) : (
            <section className="panel space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </section>
          )}
        </div>
      ) : null}

      {visited.has("Addresses") ? (
        <section className={clsx("panel overflow-hidden", tab !== "Addresses" && "hidden")}>
          <div className="panel-header">
            <h2 className="panel-title">Addresses</h2>
            <button type="button" className="btn py-1 text-xs" onClick={() => setAdding(true)}>
              <Plus size={13} /> Add address
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="table min-w-[640px]">
              <thead>
                <tr>
                  <th>Address</th>
                  <th>Label</th>
                  <th>Tags</th>
                  <th className="text-right">Balance</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {addresses.map((a) => {
                  const usd = usdByAddress.get(a.address);
                  return (
                    <tr key={a.address}>
                      <td>
                        <span className="flex items-center gap-2 font-mono text-[13px]">
                          <Link href={`/address/${a.address}`} className="hover:text-accent">
                            {shortAddress(a.address, 6)}
                          </Link>
                          <CopyButton value={a.address} />
                        </span>
                      </td>
                      <td>{a.label ?? <span className="text-dim">—</span>}</td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          {a.tags.slice(0, 3).map((t) => (
                            <span key={t} className="chip">
                              {t}
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="text-right font-mono text-[13px]">
                        {usd !== undefined ? formatUsd(usd) : <span className="text-dim">—</span>}
                      </td>
                      <td className="text-xs text-muted">{SOURCE_LABEL[a.source]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {visited.has("AI Analyst") ? (
        <div className={tab === "AI Analyst" ? "" : "hidden"}>
          <AnalystChat
            className="h-[70vh] min-h-[480px]"
            subject={{ type: "entity", id: entity.slug, name: entity.name }}
            suggestions={[
              `What has ${entity.name} been doing on-chain lately?`,
              "Largest inflows and outflows recently?",
              "Which of its wallets are most active?",
              "Anything unusual in its recent movements?",
            ]}
          />
        </div>
      ) : null}

      {editing ? (
        <EntityForm
          entity={entity}
          onClose={() => setEditing(false)}
          onSaved={(e) => void mutate({ entity: e, addresses }, { revalidate: false })}
          onDeleted={() => router.push("/entities")}
        />
      ) : null}
      {adding ? (
        <AddAddressForm
          entity={entity}
          onClose={() => setAdding(false)}
          onAdded={() => void mutate()}
        />
      ) : null}
      {alerting ? (
        <AlertForm
          target={entity.slug}
          targetType="entity"
          defaultName={`${entity.name} moves`}
          onClose={() => setAlerting(false)}
        />
      ) : null}
    </div>
  );
}

export function EntityForm({
  entity,
  onClose,
  onSaved,
  onDeleted,
}: {
  entity?: Entity;
  onClose: () => void;
  onSaved: (entity: Entity) => void;
  onDeleted?: () => void;
}) {
  const [form, setForm] = useState({
    name: entity?.name ?? "",
    type: (entity?.type ?? "individual") as EntityType,
    website: entity?.website ?? "",
    twitter: entity?.twitter ?? "",
    description: entity?.description ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = entity
        ? await sendJson<{ entity: Entity }>(`/api/entities/${entity.slug}`, "PUT", form)
        : await sendJson<{ entity: Entity }>(`/api/entities`, "POST", form);
      onSaved(res.entity);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!entity || !confirm(`Delete ${entity.name}? Its address labels will lose their entity.`)) return;
    try {
      await sendJson(`/api/entities/${entity.slug}`, "DELETE");
      onDeleted?.();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Modal title={entity ? `Edit ${entity.name}` : "New entity"} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name">
          <input className="input" value={form.name} onChange={set("name")} autoFocus />
        </Field>
        <Field label="Type">
          <select className="input" value={form.type} onChange={set("type")}>
            {ENTITY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Website">
            <input className="input" value={form.website} onChange={set("website")} placeholder="https://" />
          </Field>
          <Field label="X / Twitter handle">
            <input className="input" value={form.twitter} onChange={set("twitter")} placeholder="@handle" />
          </Field>
        </div>
        <Field label="Notes">
          <textarea className="input min-h-20" value={form.description} onChange={set("description")} />
        </Field>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <div className="flex items-center justify-between pt-1">
          {entity && entity.source !== "seed" ? (
            <button type="button" className="btn btn-ghost text-out" onClick={() => void remove()}>
              <Trash2 size={14} /> Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !form.name.trim()}>
              {saving ? <Spinner className="text-white" /> : null}
              Save
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function AddAddressForm({
  entity,
  onClose,
  onAdded,
}: {
  entity: Entity;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await sendJson(`/api/labels/${address.trim()}`, "PUT", { label, entitySlug: entity.slug });
      onAdded();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Add address to ${entity.name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Address">
          <input className="input font-mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" autoFocus />
        </Field>
        <Field label="Label (optional)">
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Hot Wallet 2" />
        </Field>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !address.trim()}>
            {saving ? <Spinner className="text-white" /> : null}
            Add
          </button>
        </div>
      </form>
    </Modal>
  );
}
