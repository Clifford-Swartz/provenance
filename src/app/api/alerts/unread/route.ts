import { handle } from "@/lib/api";
import { listEvents, unreadCount } from "@/lib/alerts/store";

export const GET = handle(async () => ({
  count: unreadCount(),
  latest: listEvents({ limit: 5, unreadOnly: true }),
}));
