import { getAddressInfo, getTokenHoldings, nativeToken } from "../blockscout";
import { getChain, type ChainKey } from "../chains";
import { emptyLabel, resolveLabels } from "../labels";
import type { AddressProfile, ChainSummary, Holding } from "../types";

export async function getAddressProfile(
  address: string,
  chains: ChainKey[],
): Promise<AddressProfile> {
  const perChain = await Promise.allSettled(
    chains.map(async (chain) => {
      const info = await getAddressInfo(chain, address);
      let tokens: Holding[] = [];
      let tokenError = false;
      if (info.hasTokens) {
        try {
          tokens = await getTokenHoldings(chain, address);
        } catch {
          tokenError = true;
        }
      }
      return { info, tokens, tokenError };
    }),
  );

  const holdings: Holding[] = [];
  const summaries: ChainSummary[] = [];
  const errors: ChainKey[] = [];
  let ens: string | null = null;
  let isContract = false;

  perChain.forEach((result, i) => {
    const chain = chains[i];
    if (result.status === "rejected") {
      errors.push(chain);
      summaries.push({ chain, nativeBalance: 0, usd: 0, tokenCount: 0, active: false });
      return;
    }
    const { info, tokens, tokenError } = result.value;
    if (tokenError) errors.push(chain);
    ens ??= info.ens;
    isContract ||= info.isContract;

    if (info.nativeBalance > 0) {
      holdings.push({
        chain,
        token: nativeToken(chain, info.nativePrice),
        amount: info.nativeBalance,
        usd: info.nativePrice !== null ? info.nativeBalance * info.nativePrice : null,
      });
    }
    holdings.push(...tokens);

    const chainUsd =
      (info.nativePrice ?? 0) * info.nativeBalance +
      tokens.reduce((s, h) => s + (!h.token.suspicious && h.usd ? h.usd : 0), 0);
    summaries.push({
      chain,
      nativeBalance: info.nativeBalance,
      usd: chainUsd,
      tokenCount: tokens.length,
      active: info.exists && (info.nativeBalance > 0 || info.hasTokens || info.isContract),
    });
  });

  holdings.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  const totalUsd = summaries.reduce((s, c) => s + c.usd, 0);

  const firstActive = summaries.find((s) => s.active)?.chain ?? "ethereum";
  const labels = await resolveLabels([
    { address, chainId: getChain(firstActive).id, ens, isContract },
  ]);
  const label = labels[address.toLowerCase()] ?? emptyLabel(address, { ens, isContract });

  return {
    address,
    label,
    totalUsd,
    chains: summaries.sort((a, b) => b.usd - a.usd),
    holdings,
    errors,
  };
}
