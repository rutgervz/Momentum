import { createBrowserClient } from "@supabase/ssr";

// Browser client. Carries the signed-in person's session; RLS applies to
// every query it makes.
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
