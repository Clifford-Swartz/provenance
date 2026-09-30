import { randomUUID } from "node:crypto";
import { getDb } from "../db";

/** "graph" chats live in the visualizer; subject is always "visualizer". */
export type ChatSubjectType = "address" | "entity" | "graph";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Tool calls made while answering, e.g. "Search the web: …". */
  steps: string[];
  status: "done" | "streaming" | "error" | "stopped";
  createdAt: number;
}

export interface Chat {
  id: string;
  subjectType: ChatSubjectType | null;
  subject: string | null;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages?: ChatMessage[];
}

interface ChatRow {
  id: string;
  subject_type: ChatSubjectType | null;
  subject: string | null;
  title: string;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  steps: string;
  status: ChatMessage["status"];
  created_at: number;
}

const toChat = (r: ChatRow): Chat => ({
  id: r.id,
  subjectType: r.subject_type,
  subject: r.subject,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  role: r.role,
  content: r.content,
  steps: JSON.parse(r.steps) as string[],
  status: r.status,
  createdAt: r.created_at,
});

export function createChat(subjectType: ChatSubjectType | null, subject: string | null): Chat {
  const now = Date.now();
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO ai_chats (id, subject_type, subject, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, subjectType, subject, "New chat", now, now);
  return { id, subjectType, subject, title: "New chat", createdAt: now, updatedAt: now, messages: [] };
}

export function getChat(id: string): Chat | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM ai_chats WHERE id = ?`).get(id) as ChatRow | undefined;
  if (!row) return null;
  const messages = (
    db.prepare(`SELECT * FROM ai_messages WHERE chat_id = ? ORDER BY created_at, rowid`).all(id) as MessageRow[]
  ).map(toMessage);
  return { ...toChat(row), messages };
}

export function listChats(subjectType: ChatSubjectType | null, subject: string | null, limit = 20): Chat[] {
  const rows = (
    subjectType
      ? getDb()
          .prepare(`SELECT * FROM ai_chats WHERE subject_type = ? AND subject = ? ORDER BY updated_at DESC LIMIT ?`)
          .all(subjectType, subject, limit)
      : getDb()
          .prepare(`SELECT * FROM ai_chats WHERE subject_type IS NULL ORDER BY updated_at DESC LIMIT ?`)
          .all(limit)
  ) as ChatRow[];
  return rows.map(toChat);
}

export function deleteChat(id: string) {
  getDb().prepare(`DELETE FROM ai_chats WHERE id = ?`).run(id);
}

export function addMessage(
  chatId: string,
  role: ChatMessage["role"],
  content: string,
  status: ChatMessage["status"] = "done",
): ChatMessage {
  const db = getDb();
  const now = Date.now();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO ai_messages (id, chat_id, role, content, steps, status, created_at) VALUES (?, ?, ?, ?, '[]', ?, ?)`,
  ).run(id, chatId, role, content, status, now);
  // The first question becomes the chat's title.
  db.prepare(
    `UPDATE ai_chats SET updated_at = ?, title = CASE WHEN title = 'New chat' AND ? = 'user' THEN ? ELSE title END WHERE id = ?`,
  ).run(now, role, content.replace(/\s+/g, " ").slice(0, 80), chatId);
  return { id, role, content, steps: [], status, createdAt: now };
}

export function finishMessage(id: string, content: string, steps: string[], status: ChatMessage["status"]) {
  getDb()
    .prepare(`UPDATE ai_messages SET content = ?, steps = ?, status = ? WHERE id = ?`)
    .run(content, JSON.stringify(steps), status, id);
}

/** Runs don't survive a restart; mark any left mid-stream as interrupted. */
export function markInterrupted() {
  getDb()
    .prepare(
      `UPDATE ai_messages SET status = 'error', content = content || '\n\n*Interrupted — the server restarted.*' WHERE status = 'streaming'`,
    )
    .run();
}
