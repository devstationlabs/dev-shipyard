import { createFileRoute } from "@tanstack/react-router";

/** Public Supabase project coordinates for the CLI. This endpoint never returns a secret key. */
export const Route = createFileRoute("/api/client-config")({ server: { handlers: {
  GET: () => {
    const url = process.env.SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return Response.json({ error: "Account service is not configured" }, { status: 503 });
    return Response.json({ supabaseUrl: url, supabaseKey: key }, { headers: { "cache-control": "public, max-age=300" } });
  },
} } });
