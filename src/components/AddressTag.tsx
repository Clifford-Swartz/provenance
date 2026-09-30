"use client";

import clsx from "clsx";
import Link from "next/link";
import { labelParts } from "@/lib/display";
import type { AddressLabel } from "@/lib/types";
import { EntityAvatar } from "./ui";

/** An address shown the way an analyst wants it: owner first, hex last. */
export function AddressTag({
  address,
  label,
  highlight,
  className,
  maxWidth = 220,
}: {
  address: string | null;
  label?: AddressLabel | null;
  highlight?: boolean;
  className?: string;
  maxWidth?: number;
}) {
  if (!address) return <span className="text-dim italic">contract creation</span>;
  const { primary, secondary, entity } = labelParts(label, address);
  const labeled = !!(entity || label?.name || label?.ens);

  return (
    <span
      className={clsx(
        "inline-flex min-w-0 items-center gap-1.5 rounded-md",
        highlight && "bg-accent/10 px-1 ring-1 ring-accent/30",
        className,
      )}
      style={{ maxWidth }}
      title={`${labeled ? `${primary}${secondary ? ` · ${secondary}` : ""}\n` : ""}${address}`}
    >
      <EntityAvatar name={primary} type={entity?.type ?? null} size={18} />
      {entity ? (
        <span className="flex min-w-0 items-baseline gap-1">
          <Link
            href={`/entity/${entity.slug}`}
            className="shrink-0 font-medium text-fg hover:text-accent"
            onClick={(e) => e.stopPropagation()}
          >
            {primary}
          </Link>
          <Link
            href={`/address/${address}`}
            className="truncate text-xs text-muted hover:text-accent"
            onClick={(e) => e.stopPropagation()}
          >
            {secondary ?? address.slice(0, 8)}
          </Link>
        </span>
      ) : (
        <Link
          href={`/address/${address}`}
          className={clsx(
            "truncate hover:text-accent",
            labeled ? "font-medium text-fg" : "font-mono text-[13px] text-muted",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {primary}
        </Link>
      )}
    </span>
  );
}
