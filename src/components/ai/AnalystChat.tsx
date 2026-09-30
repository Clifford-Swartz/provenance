"use client";

import clsx from "clsx";
import { ArrowUp, ChevronRight, History, Plus, Sparkles, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import type { Chat, ChatMessage } from "@/lib/ai/chats";
import type { GraphAction, GraphContext } from "@/lib/ai/graph-actions";
import type { AiStatus } from "@/lib/ai/engine";
import { fetcher, sendJson } from "@/lib/fetcher";
import { timeAgo } from "@/lib/format";
import { ErrorNote, Spinner } from "../ui";
import { Markdown } from "./Markdown";

export interface AnalystSubject {
  type: "address" | "entity" | "graph";
  id: string;
  name: string;
}

/** Lets Claude drive a visualizer: it gets the graph's state and receives graph actions. */
export interface GraphBridge {
  context: () => GraphContext;
  onAction: (action: GraphAction) => void;
}

type StreamEvent =
  | { type: "start"; messageId: string; userMessageId: string }
  | { type: "snapshot"; messageId: string; text: string; steps: string[] }
  | { type: "delta"; text: string }
  | { type: "step"; label: string }
  | { type: "graph"; action: GraphAction }
  | { type: "done"; messageId: string; content: string; status: ChatMessage["status"] };

/** Reads a server-sent-event response body and hands each event to `onEvent`. */
async function readEvents(res: Response, onEvent: (e: StreamEvent) => void) {
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("");
      if (data) onEvent(JSON.parse(data) as StreamEvent);
    }
  }
}

export function AnalystChat({
  subject,
  suggestions,
  initialQuestion,
  className,
  graph,
}: {
  subject?: AnalystSubject;
  suggestions: string[];
  /** Sent automatically once, in a fresh chat (used by the Ask page's ?q=). */
  initialQuestion?: string;
  className?: string;
  graph?: GraphBridge;
}) {
  const { data: status } = useSWR<AiStatus>("/api/ai/status", fetcher, { refreshInterval: 15_000 });
  const listKey = subject
    ? `/api/ai/chats?subjectType=${subject.type}&subject=${encodeURIComponent(subject.id)}`
    : "/api/ai/chats";
  const { data: list, mutate: refreshList } = useSWR<{ chats: Chat[] }>(listKey, fetcher);

  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const chosen = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // ------------------------------------------------------------ streaming

  // Latest graph handlers, for events that arrive while a run streams.
  const graphRef = useRef(graph);
  useEffect(() => {
    graphRef.current = graph;
  });

  const applyEvent = useCallback((e: StreamEvent) => {
    if (e.type === "graph") {
      graphRef.current?.onAction(e.action);
      return;
    }
    setMessages((prev) => {
      const next = [...prev];
      const last = next.at(-1);
      if (e.type === "start") {
        // Swap the optimistic placeholders for the server's ids.
        const a = next.findLastIndex((m) => m.role === "assistant" && m.status === "streaming");
        if (a !== -1) next[a] = { ...next[a], id: e.messageId };
        const u = next.findLastIndex((m) => m.role === "user" && m.id.startsWith("local-"));
        if (u !== -1) next[u] = { ...next[u], id: e.userMessageId };
        return next;
      }
      if (!last || last.role !== "assistant") return prev;
      if (e.type === "snapshot") next[next.length - 1] = { ...last, content: e.text, steps: e.steps };
      else if (e.type === "delta") next[next.length - 1] = { ...last, content: last.content + e.text };
      else if (e.type === "step") next[next.length - 1] = { ...last, steps: [...last.steps, e.label] };
      else if (e.type === "done" && e.messageId) {
        next[next.length - 1] = { ...last, content: e.content, status: e.status };
      }
      return next;
    });
    if (e.type === "done") setRunning(false);
  }, []);

  const follow = useCallback(
    async (res: Response | Promise<Response>) => {
      setRunning(true);
      try {
        await readEvents(await res, applyEvent);
      } catch (err) {
        setError((err as Error).message);
        setMessages((prev) => prev.filter((m) => m.status !== "streaming" || m.content));
      } finally {
        setRunning(false);
        void refreshList();
      }
    },
    [applyEvent, refreshList],
  );

  const showChat = useCallback(
    (res: { chat: Chat; running: boolean }) => {
      setError(null);
      setChatId(res.chat.id);
      setMessages(res.chat.messages ?? []);
      stickToBottom.current = true;
      // An answer is still being written (e.g. we navigated away and back): re-attach.
      if (res.running) void follow(fetch(`/api/ai/chats/${res.chat.id}/stream`));
    },
    [follow],
  );

  const openChat = (id: string) =>
    fetcher<{ chat: Chat; running: boolean }>(`/api/ai/chats/${id}`)
      .then(showChat)
      .catch((err: Error) => setError(err.message));

  // Open the most recent chat for this subject, unless we're starting a new question.
  useEffect(() => {
    if (chosen.current || !list || initialQuestion) return;
    const latest = list.chats[0];
    if (!latest) {
      chosen.current = true;
      return;
    }
    let cancelled = false;
    fetcher<{ chat: Chat; running: boolean }>(`/api/ai/chats/${latest.id}`)
      .then((res) => {
        if (cancelled || chosen.current) return;
        chosen.current = true;
        showChat(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [list, initialQuestion, showChat]);

  async function send(text: string, forceNew = false) {
    const content = text.trim();
    if (!content || running) return;
    chosen.current = true; // don't let the auto-opened latest chat replace this one
    setError(null);
    setInput("");
    let id = forceNew ? null : chatId;
    try {
      if (!id) {
        const res = await sendJson<{ chat: Chat }>("/api/ai/chats", "POST", {
          subjectType: subject?.type,
          subject: subject?.id,
        });
        id = res.chat.id;
        setChatId(id);
        setMessages([]);
      }
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    const now = Date.now();
    setMessages((prev) => [
      ...(forceNew ? [] : prev),
      { id: `local-u-${now}`, role: "user", content, steps: [], status: "done", createdAt: now },
      { id: `local-a-${now}`, role: "assistant", content: "", steps: [], status: "streaming", createdAt: now },
    ]);
    stickToBottom.current = true;
    void follow(
      fetch(`/api/ai/chats/${id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content, graph: graph?.context() }),
      }),
    );
  }

  // The Ask page's ?q= question, once.
  const asked = useRef(false);
  useEffect(() => {
    if (!initialQuestion || asked.current || !status?.ready) return;
    asked.current = true;
    chosen.current = true;
    void send(initialQuestion, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send once when ready
  }, [initialQuestion, status?.ready]);

  function newChat() {
    setChatId(null);
    setMessages([]);
    setError(null);
    setShowHistory(false);
  }

  async function removeChat(id: string) {
    await sendJson(`/api/ai/chats/${id}`, "DELETE");
    if (id === chatId) newChat();
    void refreshList();
  }

  // Keep the newest text in view while streaming, unless the user scrolled up.
  useEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const ready = status?.ready ?? false;
  const history = list?.chats ?? [];

  return (
    <section className={clsx("panel flex flex-col overflow-hidden", className)}>
      <div className="panel-header">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles size={15} className="shrink-0 text-accent" />
          <h2 className="panel-title shrink-0">AI Analyst</h2>
          {status ? (
            <span
              className={clsx("chip", !ready && "text-warn")}
              title={status.detail}
            >
              <span className={clsx("size-1.5 rounded-full", ready ? "bg-in" : "bg-warn")} />
              {status.mode === "local" ? "Claude Code" : "Bridge"} · {status.model}
            </span>
          ) : null}
        </div>
        <div className="relative flex items-center gap-1">
          {history.length ? (
            <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setShowHistory((v) => !v)}>
              <History size={13} /> {history.length}
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={newChat} disabled={running}>
            <Plus size={13} /> New
          </button>
          {showHistory ? (
            <div className="panel absolute top-full right-0 z-30 mt-1 max-h-80 w-80 overflow-y-auto py-1 shadow-2xl shadow-black/60">
              {history.map((c) => (
                <div
                  key={c.id}
                  className={clsx("group flex items-center gap-2 px-3 py-2 hover:bg-panel-3", c.id === chatId && "bg-panel-2")}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setShowHistory(false);
                      void openChat(c.id);
                    }}
                  >
                    <div className="truncate text-sm">{c.title}</div>
                    <div className="text-[11px] text-dim">{timeAgo(c.updatedAt)}</div>
                  </button>
                  <button
                    type="button"
                    className="text-dim opacity-0 group-hover:opacity-100 hover:text-out"
                    title="Delete chat"
                    onClick={() => void removeChat(c.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-8 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-accent/15">
              <Sparkles size={20} className="text-accent" />
            </div>
            <div className="space-y-1">
              <p className="font-medium">
                {subject ? `Ask about ${subject.name}` : "Ask anything about on-chain activity"}
              </p>
              <p className="text-sm text-muted">
                Claude reads this app&apos;s live data — labels, balances, transfers, counterparties — and can
                search the web for context.
              </p>
            </div>
            {status && !ready ? (
              <div className="w-full text-left">
                <ErrorNote>{status.detail}</ErrorNote>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="btn text-xs"
                  disabled={!ready || running}
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl min-w-0 space-y-5">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-accent/15 px-3.5 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {m.content}
                  </div>
                </div>
              ) : (
                <AssistantMessage key={m.id} message={m} />
              ),
            )}
          </div>
        )}
      </div>

      {error ? (
        <div className="px-4 pb-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : null}

      <form
        className="border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-line-2 bg-panel-2 p-1.5 focus-within:border-accent">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
            rows={1}
            placeholder={ready ? "Ask a question… (Shift+Enter for a new line)" : "AI isn't available yet"}
            disabled={!ready}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-fg placeholder:text-dim focus:outline-none"
          />
          {running ? (
            <button
              type="button"
              className="btn shrink-0 px-2.5"
              title="Stop"
              onClick={() => chatId && void sendJson(`/api/ai/chats/${chatId}/stop`, "POST")}
            >
              <Square size={13} className="fill-current" />
            </button>
          ) : (
            <button type="submit" className="btn btn-primary shrink-0 px-2.5" disabled={!ready || !input.trim()} title="Send">
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

function AssistantMessage({ message }: { message: ChatMessage }) {
  const streaming = message.status === "streaming";
  const [open, setOpen] = useState(false);
  const steps = message.steps;
  return (
    <div className="space-y-2">
      {steps.length ? (
        streaming ? (
          <ul className="space-y-1 text-xs text-muted">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2">
                {i === steps.length - 1 && !message.content ? <Spinner className="size-3" /> : <span className="size-3 text-center text-in">✓</span>}
                <span className="truncate">{s}</span>
              </li>
            ))}
          </ul>
        ) : (
          <button
            type="button"
            className="flex items-center gap-1 text-xs text-dim hover:text-muted"
            onClick={() => setOpen((v) => !v)}
          >
            <ChevronRight size={12} className={clsx("transition-transform", open && "rotate-90")} />
            {steps.length} research step{steps.length === 1 ? "" : "s"}
          </button>
        )
      ) : null}
      {!streaming && open ? (
        <ul className="space-y-0.5 border-l border-line pl-3 text-xs text-dim">
          {steps.map((s, i) => (
            <li key={i} className="truncate">
              {s}
            </li>
          ))}
        </ul>
      ) : null}
      {message.content ? (
        <Markdown>{message.content}</Markdown>
      ) : streaming ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> {steps.length ? "Working…" : "Thinking…"}
        </div>
      ) : null}
      {message.status === "error" ? <p className="text-xs text-out">The answer didn&apos;t finish.</p> : null}
    </div>
  );
}
