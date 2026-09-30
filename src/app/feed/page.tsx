import type { Metadata } from "next";
import { WhaleFeed } from "@/components/WhaleFeed";

export const metadata: Metadata = { title: "Live Feed" };

export default function FeedPage() {
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-5">
      <div>
        <h1 className="text-2xl font-semibold">Live Feed</h1>
        <p className="text-sm text-muted">Large transfers across Ethereum and its L2s, labeled as they happen.</p>
      </div>
      <WhaleFeed />
    </div>
  );
}
