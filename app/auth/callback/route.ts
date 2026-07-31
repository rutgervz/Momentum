import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// OAuth landing: exchanges the provider code for a session, then returns to
// the commons. The profiles row is created by a database trigger on the first
// sign-in (see supabase/migrations, handle_new_user).
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}/`);
    }
  }

  return NextResponse.redirect(`${origin}/?auth_error=1`);
}
