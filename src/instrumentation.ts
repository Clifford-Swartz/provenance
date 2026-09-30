export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  // AI answers that were mid-stream when the server stopped can't resume.
  const { markInterrupted } = await import("./lib/ai/chats");
  markInterrupted();

  if (process.env.DISABLE_ALERT_POLLER === "1") return;
  const { startAlertPoller } = await import("./lib/alerts/poller");
  startAlertPoller();
}
