"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function SignInWithGoogle() {
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error) {
      setBusy(false);
      window.location.assign("/?auth_error=1");
    }
  }

  return (
    <button
      type="button"
      className="button primary"
      onClick={signIn}
      disabled={busy}
    >
      {busy ? "Opening Google…" : "Continue with Google"}
    </button>
  );
}
