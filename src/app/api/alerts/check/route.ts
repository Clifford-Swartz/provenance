import { handle } from "@/lib/api";
import { runAlertsOnce } from "@/lib/alerts/poller";
import { listRules } from "@/lib/alerts/store";

/** Runs every enabled alert immediately instead of waiting for the poller. */
export const POST = handle(async () => {
  await runAlertsOnce();
  return { rules: listRules() };
});
