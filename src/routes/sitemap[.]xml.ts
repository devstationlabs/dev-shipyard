import { createFileRoute } from "@tanstack/react-router";
import { requestOrigin, sitemapUrls, sitemapXml } from "@/lib/seo/sitemap";

// /sitemap.xml: this hostname's public pages (lib/seo/sitemap.ts).
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const { origin, host } = requestOrigin(request);
        return new Response(sitemapXml(sitemapUrls(origin, host)), {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
