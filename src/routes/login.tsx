import { createFileRoute } from "@tanstack/react-router";
import { usePrivyUi } from "@/components/account/privy-loader";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "Sign in: DevStation" }] }),
  component: Login,
});

function Login() {
  const PrivyLogin = usePrivyUi()?.PrivyLogin;
  if (!import.meta.env.VITE_PRIVY_APP_ID) return <div className="mx-auto flex min-h-[75vh] max-w-md flex-col justify-center px-6 text-sm">
    <h1 className="text-2xl font-semibold">Account sign-in is being configured</h1>
    <p className="mt-3 text-muted-foreground">DevStation needs its Privy App ID before sign-in is available.</p>
  </div>;
  return PrivyLogin ? <PrivyLogin /> : <div role="status" className="px-6 py-20 text-sm text-muted-foreground">Preparing sign-in…</div>;
}
