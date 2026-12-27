/**
 * Safe POST helper for /api/* routes that guards against HTML error pages or
 * static-host SPA fallbacks (which otherwise throw "Unexpected token '<'").
 */
export async function postJson<T>(
  url: string,
  payload: unknown,
  fallbackError: string,
  signal?: AbortSignal,
): Promise<T> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  const contentType = resp.headers.get("content-type") || "";
  const rawText = await resp.text();
  const trimmed = rawText.trimStart();

  const looksLikeHtml =
    contentType.includes("text/html") ||
    trimmed.startsWith("<!DOCTYPE") ||
    trimmed.startsWith("<!doctype") ||
    trimmed.startsWith("<html");

  if (looksLikeHtml) {
    throw new Error(
      "The generation API is unavailable on this website host (it returned an HTML page instead of JSON). Deploy the full-stack Node server (server.ts) with GEMINI_API_KEY configured—static-only hosting only supports the video editor and local video imports.",
    );
  }

  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new Error(
        resp.ok
          ? "The server returned an unexpected non-JSON response."
          : `${fallbackError} (HTTP ${resp.status})`,
      );
    }
  }

  if (!resp.ok) {
    const serverErr = typeof data.error === "string" ? data.error : "";
    throw new Error(serverErr || `${fallbackError} (HTTP ${resp.status})`);
  }

  return data as T;
}
