import { shortAddress } from "./format";
import type { AddressLabel } from "./types";

/** How to show an address: its entity, specific label, ENS name or short hex. */
export function labelParts(label: AddressLabel | null | undefined, address: string) {
  const entity = label?.entity ?? null;
  const name = label?.name ?? null;
  const ens = label?.ens ?? null;
  if (entity) {
    const secondary =
      name && name.toLowerCase() !== entity.name.toLowerCase() ? name : (ens ?? null);
    return { primary: entity.name, secondary, entity };
  }
  if (name) return { primary: name, secondary: ens, entity: null };
  if (ens) return { primary: ens, secondary: null, entity: null };
  return { primary: shortAddress(address), secondary: null, entity: null };
}

export function labelText(label: AddressLabel | null | undefined, address: string) {
  const { primary, secondary } = labelParts(label, address);
  return secondary ? `${primary} · ${secondary}` : primary;
}

export function isLabeled(label: AddressLabel | null | undefined) {
  return !!(label?.entity || label?.name || label?.ens);
}
