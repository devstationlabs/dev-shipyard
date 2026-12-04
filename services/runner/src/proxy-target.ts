/** Where this turn reaches a model: DevStation's proxy and the turn's pass. */
export function proxyTarget(value: unknown): { url: string; token: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { url, token } = value as { url?: unknown; token?: unknown };
  if (typeof url !== "string" || typeof token !== "string") return undefined;
  // DevStation serves the model at /api/agent/model; /api/model is the
  // standalone agent site's address.
  if (!/^https?:\/\/[^/]+\/api\/(?:agent\/)?model$/.test(url) || token.length > 4000) {
    return undefined;
  }
  return { url, token };
}
