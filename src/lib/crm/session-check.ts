// Only retry the session lookup. A confirmed 401 already returns null in the adapter.
export class SessionCheckError extends Error {}
const delays = [450, 1100];
export async function checkSession(read: () => Promise<string | null>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const status = error instanceof Error && "status" in error && typeof error.status === "number"
        ? error.status : 0;
      if (status === 429) {
        throw new SessionCheckError("Session checks are temporarily limited. Wait up to 15 minutes and retry here.");
      }
      if (attempt < delays.length && [0, 408, 500, 502, 503, 504].includes(status)) {
        await new Promise(resolve => setTimeout(resolve, delays[attempt]));
        continue;
      }
      if (status) {
        throw new SessionCheckError(`Session check failed (HTTP ${status}). Please try again shortly.`);
      }
      throw new SessionCheckError(typeof navigator !== "undefined" && navigator.onLine === false
        ? "You're offline. Reconnect and try again."
        : "No usable session response. Check your connection and try again.");
    }
  }
}
