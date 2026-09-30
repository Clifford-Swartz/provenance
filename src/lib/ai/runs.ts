import { getEntity, resolveLabels } from "../labels";
import { labelText } from "../display";
import { addMessage, finishMessage, type Chat } from "./chats";
import { runAi } from "./engine";
import type { GraphAction, GraphContext } from "./graph-actions";
import { ANALYST_SYSTEM_PROMPT, composePrompt, GRAPH_PROMPT, type ChatSubject } from "./prompts";

/*
 * One active run per chat. Runs live in memory so a browser can leave and
 * come back mid-answer (it re-subscribes via /stream); the finished message
 * is always written to the database, whether or not anyone is listening.
 */

export type RunEvent =
  | { type: "start"; messageId: string; userMessageId: string }
  | { type: "delta"; text: string }
  | { type: "step"; label: string }
  | { type: "graph"; action: GraphAction }
  | { type: "done"; messageId: string; content: string; status: "done" | "error" | "stopped" };

interface ActiveRun {
  chatId: string;
  /** Asked from the visualizer: Claude may drive the graph with graph_* tools. */
  graph: boolean;
  messageId: string;
  userMessageId: string;
  text: string;
  steps: string[];
  controller: AbortController;
  listeners: Set<(e: RunEvent) => void>;
}

const g = globalThis as unknown as { __aiRuns?: Map<string, ActiveRun> };
const runs = (g.__aiRuns ??= new Map());

export class RunBusy extends Error {}

export function activeRun(chatId: string) {
  return runs.get(chatId) ?? null;
}

/** Sends a graph action to the browser following this chat's run. */
export function emitGraphAction(chatId: string, action: GraphAction) {
  const run = runs.get(chatId);
  if (!run?.graph) return false;
  for (const listener of run.listeners) listener({ type: "graph", action });
  return true;
}

async function describeSubject(chat: Chat): Promise<ChatSubject | null> {
  if (!chat.subjectType || !chat.subject || chat.subjectType === "graph") return null;
  if (chat.subjectType === "entity") {
    const e = getEntity(chat.subject);
    return {
      type: "entity",
      id: chat.subject,
      description: e ? `${e.name} (${e.type}), ${e.addressCount ?? 0} known addresses` : "unknown entity",
    };
  }
  const labels = await resolveLabels([{ address: chat.subject, chainId: 1 }]);
  const l = labels[chat.subject.toLowerCase()];
  const text = labelText(l, chat.subject);
  return {
    type: "address",
    id: chat.subject,
    description: l?.entity || l?.name || l?.ens ? `labeled "${text}"${l?.entity ? ` (${l.entity.type})` : ""}` : "no known label",
  };
}

export async function startRun(
  chat: Chat,
  userText: string,
  origin: string,
  opts: { graph?: GraphContext } = {},
): Promise<ActiveRun> {
  if (runs.has(chat.id)) throw new RunBusy("This chat is already answering");

  const history = (chat.messages ?? [])
    .filter((m) => m.content && (m.status === "done" || m.status === "stopped"))
    .map((m) => ({ role: m.role, content: m.content }));
  const subject = await describeSubject(chat);

  const userMessage = addMessage(chat.id, "user", userText);
  const assistant = addMessage(chat.id, "assistant", "", "streaming");
  const run: ActiveRun = {
    chatId: chat.id,
    graph: !!opts.graph,
    messageId: assistant.id,
    userMessageId: userMessage.id,
    text: "",
    steps: [],
    controller: new AbortController(),
    listeners: new Set(),
  };
  runs.set(chat.id, run);

  const emit = (e: RunEvent) => {
    for (const listener of run.listeners) listener(e);
  };

  const finish = (content: string, status: "done" | "error" | "stopped") => {
    finishMessage(run.messageId, content, run.steps, status);
    runs.delete(chat.id);
    emit({ type: "done", messageId: run.messageId, content, status });
    run.listeners.clear();
  };

  runAi({
    systemPrompt: opts.graph ? [ANALYST_SYSTEM_PROMPT, GRAPH_PROMPT].join("\n\n") : ANALYST_SYSTEM_PROMPT,
    prompt: composePrompt(subject, history, userText, opts.graph),
    origin,
    runId: chat.id,
    signal: run.controller.signal,
    onEvent: (e) => {
      if (e.type === "delta") {
        run.text += e.text;
        emit({ type: "delta", text: e.text });
      } else {
        run.steps.push(e.label);
        emit({ type: "step", label: e.label });
      }
    },
  })
    .then((text) => finish(text || run.text, "done"))
    .catch((err: Error) => {
      if (run.controller.signal.aborted) {
        finish(run.text ? `${run.text}\n\n*Stopped.*` : "*Stopped.*", "stopped");
      } else {
        console.warn("[ai] run failed:", err.message);
        finish(`${run.text ? `${run.text}\n\n` : ""}*Couldn't finish: ${err.message}*`, "error");
      }
    });

  return run;
}

export function stopRun(chatId: string) {
  runs.get(chatId)?.controller.abort();
}

/** Server-sent-event stream of a run: a snapshot of progress so far, then live events. */
export function runStream(chatId: string, run: ActiveRun | null) {
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: RunEvent | { type: "snapshot"; messageId: string; text: string; steps: string[] }) => {
        try {
          controller.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        } catch {
          unsubscribe();
        }
      };
      if (!run) {
        send({ type: "done", messageId: "", content: "", status: "done" });
        controller.close();
        return;
      }
      send({ type: "start", messageId: run.messageId, userMessageId: run.userMessageId });
      if (run.text || run.steps.length) {
        send({ type: "snapshot", messageId: run.messageId, text: run.text, steps: run.steps });
      }
      const listener = (e: RunEvent) => {
        send(e);
        if (e.type === "done") {
          unsubscribe();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      };
      run.listeners.add(listener);
      unsubscribe = () => run.listeners.delete(listener);
    },
    cancel() {
      // The browser left; the run keeps going and still saves its answer.
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "content-encoding": "none",
      connection: "keep-alive",
    },
  });
}
