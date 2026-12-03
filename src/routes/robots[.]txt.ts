import { createFileRoute } from "@tanstack/react-router";
import { requestOrigin, robotsTxt } from "@/lib/seo/sitemap";

// /robots.txt, pointing at this hostname's own sitemap.
export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(robotsTxt(requestOrigin(request).origin), {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        }),
    },
  },
});
