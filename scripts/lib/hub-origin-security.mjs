import assert from "node:assert/strict";

const WORKSPACE = "00000000-0000-4000-8000-000000001172";

/** Sweep response owners as well as success, refusal and unknown-route paths. */
export const HUB_ORIGIN_ROUTES = [
  "/", `/${WORKSPACE}/00000000-0000-4000-8000-000000001174`,
  "/uberblick-config.json", "/uberblick-build.json", "/ws", "/ws/unknown",
  "/auth/claim-state", "/auth/credential/renew", "/auth/manage",
  "/auth/github/start", "/auth/github/collect", "/auth/github/cancel",
  "/auth/browser/start", "/auth/browser/collect", "/auth/browser/cancel",
  "/auth/browser/session", "/auth/browser/sign-out", "/auth/unknown",
  "/oauth/authorize", "/oauth/consent/read", "/oauth/consent/submit",
  "/oauth/token", "/oauth/register", "/oauth/unknown",
  "/.well-known/oauth-authorization-server", `/mcp/${WORKSPACE}`, "/mcp/unknown",
  `/.well-known/oauth-protected-resource/mcp/${WORKSPACE}`,
  "/.well-known/oauth-protected-resource/unknown",
];

export function assertOriginResponse(response, policy, context) {
  assert.equal(response.headers["content-security-policy"], policy, context);
  for (const name of ["content-security-policy", "x-content-type-options"]) {
    assert.equal(response.rawHeaders.filter((field, index) => index % 2 === 0 && field.toLowerCase() === name).length, 1,
      `${context}: exactly one ${name}`);
  }
  assert.equal(response.headers["x-content-type-options"], "nosniff", context);
  assert.equal(response.headers["content-security-policy-report-only"], undefined, context);
  if (response.body.length === 0) return;
  const type = response.headers["content-type"];
  assert.ok(type, `${context}: a body declares its type`);
  if (/^(?:text\/|application\/(?:[^;]+\+)?json\b)/i.test(type)) {
    assert.match(type, /;\s*charset=utf-8\b/i, `${context}: explicit UTF-8`);
  }
  if (context.includes("/auth/") || context.includes("/mcp/") || context.includes(".json") ||
    context.includes("/.well-known/") || context.includes("/oauth/consent/") ||
    context.includes("/oauth/token") || context.includes("/oauth/register")) {
    assert.match(type, /^application\/json\b/i, `${context}: data is never HTML`);
  }
}

export async function assertHubOriginSecurity(request, policy, html) {
  const assets = [...html.matchAll(/(?:src|href)="(\/(?:assets|fonts)\/[^"#?]+)"/g)].map(match => match[1]);
  assert.ok(assets.some(path => path.endsWith(".js")), "the sweep includes a real script asset");
  for (const path of new Set([...HUB_ORIGIN_ROUTES, ...assets])) {
    for (const method of path.startsWith("/auth/") || path.startsWith("/oauth/") || path.startsWith("/mcp/")
      ? ["GET", "POST", "OPTIONS", ...(path.startsWith("/mcp/") ? ["DELETE"] : [])] : ["GET", "HEAD"]) {
      const response = await request(path, method);
      assertOriginResponse(response, policy, `${method} ${path}`);
    }
  }
}
