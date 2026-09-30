import { createFileRoute } from "@tanstack/react-router";
import { requestAccount } from "@/lib/account/server";
import { trustedDatabase } from "@/lib/account/server";

export const Route = createFileRoute("/auth/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const account = requestAccount(request);
        if (!account) return Response.redirect(new URL("/login?error=unavailable", request.url));
        const params = new URL(request.url).searchParams;
        const code = params.get("code");
        const tokenHash = params.get("token_hash");
        const { error } = code
          ? await account.client.auth.exchangeCodeForSession(code)
          : tokenHash && params.get("type") === "email"
            ? await account.client.auth.verifyOtp({ token_hash: tokenHash, type: "email" })
            : { error: new Error("Missing sign-in token") };
        if (!error) {
          const user = await account.user();
          const db = trustedDatabase();
          if (user && db) {
            const source = request.headers.get("cookie")?.match(/(?:^|;\s*)ds_source=([^;]+)/)?.[1] || "direct";
            const allowed = new Set(["qie", "zealy", "hackathon", "ambassador", "x", "discord", "linkedin", "direct", "other"]);
            await db.from("acquisition_attribution").upsert({ user_id: user.id, source: allowed.has(source) ? source : "other" }, { onConflict: "user_id", ignoreDuplicates: true });
          }
        }
        const target = new URL(error ? "/login?error=sign_in_failed" : "/overview", request.url);
        return account.response(Response.redirect(target));
      },
    },
  },
});
