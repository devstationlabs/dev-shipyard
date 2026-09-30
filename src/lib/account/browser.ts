import { createBrowserClient } from "@supabase/ssr";

/** Browser code receives only the publishable key. */
export function browserAccount() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  return url && key ? createBrowserClient(url, key) : null;
}
