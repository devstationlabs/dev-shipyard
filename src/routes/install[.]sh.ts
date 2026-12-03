import { createFileRoute } from "@tanstack/react-router";
import { installScript } from "@/lib/cli-install/script";

// curl -fsSL https://devstation.online/install.sh | sh
export const Route = createFileRoute("/install.sh")({
  server: {
    handlers: {
      GET: () =>
        new Response(installScript(), {
          headers: {
            "content-type": "text/x-shellscript; charset=utf-8",
            "cache-control": "public, max-age=300",
          },
        }),
    },
  },
});
