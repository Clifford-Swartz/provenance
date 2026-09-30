import { Activity, Bell, Building2, Network } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { SearchBar } from "@/components/SearchBar";
import { EntityAvatar } from "@/components/ui";
import { WhaleFeed } from "@/components/WhaleFeed";
import { CHAINS } from "@/lib/chains";
import { getEntity } from "@/lib/labels";

const FEATURED = [
  "binance",
  "coinbase",
  "vitalik-buterin",
  "justin-sun",
  "wintermute",
  "jump-trading",
  "tether",
  "lazarus-group",
];

const TOOLS = [
  {
    href: "/visualizer",
    icon: Network,
    title: "Visualizer",
    body: "Map fund flows between addresses and follow the money hop by hop.",
  },
  {
    href: "/feed",
    icon: Activity,
    title: "Live Feed",
    body: "Watch large stablecoin, ETH and BTC moves across chains as they land.",
  },
  {
    href: "/entities",
    icon: Building2,
    title: "Entities",
    body: "Browse exchanges, funds and individuals, or label your own.",
  },
  {
    href: "/alerts",
    icon: Bell,
    title: "Alerts",
    body: "Get notified when a wallet or entity moves funds over a threshold.",
  },
];

export default async function Home() {
  await connection();
  const featured = FEATURED.map((slug) => getEntity(slug)).filter((e) => e !== null);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-8 px-4 pt-14 pb-10">
      <section className="mx-auto max-w-3xl space-y-6 text-center">
        <div className="space-y-3">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            Know who&apos;s behind{" "}
            <span className="bg-gradient-to-r from-[#6aa2ff] to-[#2f6fe8] bg-clip-text text-transparent">
              the transaction
            </span>
          </h1>
          <p className="text-muted">
            Address profiles, entity attribution, fund-flow graphs and whale alerts across{" "}
            {CHAINS.map((c) => c.name).join(", ")}.
          </p>
        </div>
        <SearchBar size="lg" autoFocus />
        <div className="flex flex-wrap justify-center gap-2">
          {featured.map((e) => (
            <Link key={e.slug} href={`/entity/${e.slug}`} className="chip py-1 text-sm hover:border-dim hover:text-fg">
              <EntityAvatar name={e.name} type={e.type} size={16} />
              {e.name}
            </Link>
          ))}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TOOLS.map(({ href, icon: Icon, title, body }) => (
          <Link
            key={href}
            href={href}
            className="panel group space-y-1.5 p-4 transition-colors hover:border-line-2 hover:bg-panel-2"
          >
            <div className="flex items-center gap-2 font-medium">
              <Icon size={16} className="text-accent" />
              {title}
            </div>
            <p className="text-sm text-muted">{body}</p>
          </Link>
        ))}
      </section>

      <WhaleFeed compact />
    </div>
  );
}
