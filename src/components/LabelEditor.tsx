"use client";

import { useState } from "react";
import useSWR from "swr";
import { ENTITY_TYPES } from "@/lib/entity-types";
import { fetcher, sendJson } from "@/lib/fetcher";
import type { AddressLabel, Entity, EntityType } from "@/lib/types";
import { ErrorNote, Field, Modal, Spinner } from "./ui";

export function LabelEditor({
  address,
  current,
  onClose,
  onSaved,
}: {
  address: string;
  current: AddressLabel | null;
  onClose: () => void;
  onSaved: (label: AddressLabel) => void;
}) {
  const { data } = useSWR<{ entities: Entity[] }>("/api/entities", fetcher);
  const [label, setLabel] = useState(current?.name ?? "");
  const [entitySlug, setEntitySlug] = useState(current?.entity?.slug ?? "");
  const [newEntity, setNewEntity] = useState<{ name: string; type: EntityType } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      let slug = entitySlug;
      if (newEntity) {
        const res = await sendJson<{ entity: Entity }>("/api/entities", "POST", newEntity);
        slug = res.entity.slug;
      }
      const res = await sendJson<{ label: AddressLabel }>(`/api/labels/${address}`, "PUT", {
        label,
        entitySlug: slug,
      });
      onSaved(res.label);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    try {
      const res = await sendJson<{ label: AddressLabel }>(`/api/labels/${address}`, "DELETE");
      onSaved(res.label);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Label address" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="font-mono text-xs break-all text-dim">{address}</p>
        <Field label="Label" hint="A specific name, e.g. “Hot Wallet 3” or “Suspected team wallet”.">
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
        </Field>

        {newEntity ? (
          <div className="space-y-3 rounded-lg border border-line-2 p-3">
            <Field label="New entity name">
              <input
                className="input"
                value={newEntity.name}
                onChange={(e) => setNewEntity({ ...newEntity, name: e.target.value })}
              />
            </Field>
            <Field label="Type">
              <select
                className="input"
                value={newEntity.type}
                onChange={(e) => setNewEntity({ ...newEntity, type: e.target.value as EntityType })}
              >
                {ENTITY_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => setNewEntity(null)}>
              ← Pick an existing entity instead
            </button>
          </div>
        ) : (
          <Field label="Entity" hint="Group this address with others controlled by the same owner.">
            <div className="flex gap-2">
              <select className="input" value={entitySlug} onChange={(e) => setEntitySlug(e.target.value)}>
                <option value="">— none —</option>
                {data?.entities.map((e) => (
                  <option key={e.slug} value={e.slug}>
                    {e.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn shrink-0"
                onClick={() => setNewEntity({ name: "", type: "individual" })}
              >
                New
              </button>
            </div>
          </Field>
        )}

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          {current?.source === "user" ? (
            <button type="button" className="btn btn-ghost text-out" onClick={() => void remove()} disabled={saving}>
              Remove my label
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || (!label.trim() && !entitySlug && !newEntity?.name.trim())}
            >
              {saving ? <Spinner className="text-white" /> : null}
              Save label
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
