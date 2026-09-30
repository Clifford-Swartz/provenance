import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getAddress, isAddress } from "viem";
import { AddressView } from "@/components/AddressView";
import { labelText } from "@/lib/display";
import { emptyLabel, resolveLabels } from "@/lib/labels";

async function load(raw: string) {
  const decoded = decodeURIComponent(raw);
  if (!isAddress(decoded, { strict: false })) return null;
  const address = getAddress(decoded.toLowerCase());
  const labels = await resolveLabels([{ address, chainId: 1 }]);
  return { address, label: labels[address.toLowerCase()] ?? emptyLabel(address) };
}

export async function generateMetadata(props: PageProps<"/address/[address]">): Promise<Metadata> {
  await connection();
  const data = await load((await props.params).address);
  return { title: data ? labelText(data.label, data.address) : "Address not found" };
}

export default async function AddressPage(props: PageProps<"/address/[address]">) {
  await connection();
  const data = await load((await props.params).address);
  if (!data) notFound();
  return <AddressView key={data.address} address={data.address} initialLabel={data.label} />;
}
