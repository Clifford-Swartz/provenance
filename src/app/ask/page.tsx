import type { Metadata } from "next";
import { AnalystChat } from "@/components/ai/AnalystChat";

export const metadata: Metadata = { title: "Ask AI" };

export default async function AskPage(props: PageProps<"/ask">) {
  const { q } = await props.searchParams;
  const question = typeof q === "string" && q.trim() ? q.trim().slice(0, 1000) : undefined;
  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-1 flex-col px-4 py-5">
      <AnalystChat
        // A new ?q= starts a fresh chat.
        key={question ?? "ask"}
        className="h-[calc(100vh-7rem)] min-h-[520px]"
        initialQuestion={question}
        suggestions={[
          "Who is moving the most USDC right now?",
          "What has Vitalik's wallet done recently?",
          "Which exchanges are seeing big inflows in the live feed?",
          "What has the Bybit exploiter been doing lately?",
        ]}
      />
    </div>
  );
}
