import type { Metadata } from "next";
import { isAddress } from "viem";
import { Visualizer } from "@/components/Visualizer";
import { resolveLabels } from "@/lib/labels";

export const metadata: Metadata = { title: "Visualizer" };

export default async function VisualizerPage(props: PageProps<"/visualizer">) {
  const params = await props.searchParams;
  const raw = [params.address].flat().filter((v): v is string => typeof v === "string");
  const addresses = raw
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => isAddress(v, { strict: false }))
    .slice(0, 20);
  const entity = typeof params.entity === "string" ? params.entity : null;
  // Label the starting nodes up front so they don't flash as raw hex.
  const initialLabels = await resolveLabels(addresses.map((address) => ({ address, chainId: 1 })));
  return (
    <Visualizer
      key={`${addresses.join(",")}|${entity ?? ""}`}
      initialAddresses={addresses}
      initialEntity={entity}
      initialLabels={initialLabels}
    />
  );
}
