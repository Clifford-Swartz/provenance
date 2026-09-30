"use client";

import clsx from "clsx";
import { BellPlus, ExternalLink, FileCode2, Network, Sparkles, Tag } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { explorerAddressUrl, getChain } from "@/lib/chains";
import { labelParts } from "@/lib/display";
import { entityTypeMeta } from "@/lib/entity-types";
import { fetcher } from "@/lib/fetcher";
import { formatUsd } from "@/lib/format";
import type { AddressLabel, AddressProfile } from "@/lib/types";
import { AnalystChat } from "./ai/AnalystChat";
import { AlertForm } from "./AlertForm";
import { CounterpartiesTable } from "./CounterpartiesTable";
import { ChainBreakdown, HoldingsTable } from "./HoldingsTable";
import { LabelEditor } from "./LabelEditor";
import { TransfersPanel } from "./TransfersPanel";
import { CopyButton, EntityAvatar, ErrorNote, PartialNote, Skeleton } from "./ui";

const TABS = ["Transfers", "Holdings", "Counterparties", "AI Analyst"] as const;
type Tab = (typeof TABS)[number];

export function AddressView({
  address,
  initialLabel,
}: {
  address: string;
  initialLabel: AddressLabel;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [tab, setTab] = useState<Tab>("Transfers");
  const [visited, setVisited] = useState<Set<Tab>>(new Set(["Transfers"]));
  const [editing, setEditing] = useState(false);
  const [alerting, setAlerting] = useState(false);

  const { data: profile, error } = useSWR<AddressProfile>(`/api/address/${address}`, fetcher, {
    revalidateOnFocus: false,
  });

  const effectiveLabel: AddressLabel = {
    ...label,
    ens: label.ens ?? profile?.label.ens ?? null,
    isContract: label.isContract || !!profile?.label.isContract,
  };
  const { primary, secondary, entity } = labelParts(effectiveLabel, address);
  const typeMeta = entity ? entityTypeMeta(entity.type) : null;
  const activeChains = profile?.chains.filter((c) => c.active) ?? [];
  const pricedAssets =
    profile?.holdings.filter((h) => !h.token.suspicious && h.usd !== null && h.usd >= 1).length ?? 0;
  const lowerAddress = address.toLowerCase();

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-5">
      {/* ---------------------------------------------------------------- header */}
      <section className="panel p-5">
        <div className="flex flex-wrap items-start gap-4">
          <EntityAvatar name={primary} type={entity?.type ?? null} size={52} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {entity ? (
                <Link href={`/entity/${entity.slug}`} className="text-2xl font-semibold hover:text-accent">
                  {entity.name}
                </Link>
              ) : (
                <h1 className={clsx("text-2xl font-semibold", !label.name && !effectiveLabel.ens && "font-mono text-xl")}>
                  {label.name || effectiveLabel.ens ? primary : "Unlabeled address"}
                </h1>
              )}
              {secondary ? <span className="text-lg text-muted">{secondary}</span> : null}
              {typeMeta ? (
                <span className="chip" style={{ color: typeMeta.color, borderColor: `${typeMeta.color}55` }}>
                  {typeMeta.label}
                </span>
              ) : null}
              {effectiveLabel.isContract ? (
                <span className="chip">
                  <FileCode2 size={11} /> Contract
                </span>
              ) : null}
              {label.tags.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
              {label.source ? (
                <span className="text-[11px] text-dim" title="Where this label came from">
                  via {label.source === "blockscout" ? "public labels" : label.source === "seed" ? "curated list" : "you"}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2 font-mono text-sm text-muted">
              <span className="break-all">{address}</span>
              <CopyButton value={address} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              <Tag size={14} /> Label
            </button>
            <button type="button" className="btn" onClick={() => setAlerting(true)}>
              <BellPlus size={14} /> Alert
            </button>
            <Link href={`/visualizer?address=${address}`} className="btn btn-primary">
              <Network size={14} /> Visualize
            </Link>
          </div>
        </div>

        {/* stats */}
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 md:grid-cols-4">
          <Stat label="Portfolio value">
            {profile ? formatUsd(profile.totalUsd) : error ? "—" : <Skeleton className="h-7 w-28" />}
          </Stat>
          <Stat label="Active chains">
            {profile ? activeChains.length : error ? "—" : <Skeleton className="h-7 w-10" />}
          </Stat>
          <Stat label="Priced assets">
            {profile ? pricedAssets : error ? "—" : <Skeleton className="h-7 w-10" />}
          </Stat>
          <Stat label="Explorers">
            <span className="flex flex-wrap gap-1.5 pt-1">
              {(activeChains.length ? activeChains.map((c) => c.chain) : (["ethereum"] as const)).map((c) => (
                <a
                  key={c}
                  href={explorerAddressUrl(c, address)}
                  target="_blank"
                  rel="noreferrer"
                  className="chip hover:text-fg"
                >
                  {getChain(c).name} <ExternalLink size={10} />
                </a>
              ))}
            </span>
          </Stat>
        </div>
        {profile && profile.totalUsd > 0 ? (
          <div className="mt-4">
            <ChainBreakdown chains={profile.chains} />
          </div>
        ) : null}
        {error ? (
          <div className="mt-4">
            <ErrorNote>Couldn&apos;t load balances: {(error as Error).message}</ErrorNote>
          </div>
        ) : null}
        {profile ? <PartialNote chains={profile.errors} /> : null}
      </section>

      {/* ---------------------------------------------------------------- tabs */}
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
          </button>
        ))}
      </div>

      {/* Visited tabs stay mounted so their filters and pages survive switching. */}
      <div className={tab === "Transfers" ? "" : "hidden"}>
        <TransfersPanel endpoint={`/api/address/${address}/transfers`} focal={[lowerAddress]} />
      </div>
      {visited.has("Holdings") ? (
        <div className={tab === "Holdings" ? "" : "hidden"}>
          {profile ? (
            <HoldingsTable holdings={profile.holdings} />
          ) : (
            <section className="panel space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </section>
          )}
        </div>
      ) : null}
      {visited.has("Counterparties") ? (
        <div className={tab === "Counterparties" ? "" : "hidden"}>
          <CounterpartiesTable address={address} />
        </div>
      ) : null}
      {visited.has("AI Analyst") ? (
        <div className={tab === "AI Analyst" ? "" : "hidden"}>
          <AnalystChat
            className="h-[70vh] min-h-[480px]"
            subject={{ type: "address", id: address, name: primary }}
            suggestions={[
              "Who controls this address?",
              "Summarize its recent activity",
              "Where does its money come from and go?",
              "Any red flags — mixers, exploits, sanctioned entities?",
            ]}
          />
        </div>
      ) : null}

      {editing ? (
        <LabelEditor
          address={address}
          current={label}
          onClose={() => setEditing(false)}
          onSaved={(l) => setLabel(l)}
        />
      ) : null}
      {alerting ? (
        <AlertForm
          target={address}
          targetType="address"
          defaultName={`Watch ${primary}`}
          onClose={() => setAlerting(false)}
        />
      ) : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium tracking-wider text-dim uppercase">{label}</div>
      <div className="text-xl font-semibold">{children}</div>
    </div>
  );
}
