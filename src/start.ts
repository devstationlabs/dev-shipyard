import { createStart, createMiddleware, createCsrfMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

const accountMutationPaths = new Set([
  "/api/agent-turn", "/api/projects", "/api/conversations", "/api/project-import",
  "/api/project-template", "/api/wallets", "/api/deployments", "/api/cli-session",
  "/api/github-project", "/api/github", "/api/github/push",
]);
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => {
    if (ctx.handlerType === "serverFn") return true;
    if (["GET", "HEAD", "OPTIONS"].includes(ctx.request.method)) return false;
    if (!accountMutationPaths.has(new URL(ctx.request.url).pathname)) return false;
    // CLI bearer calls do not rely on ambient browser cookies.
    return !/^Bearer\s+/i.test(ctx.request.headers.get("authorization") || "");
  },
});

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
