"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createWorld } from "@/lib/world";

export type BeginWorldState = {
  refusal?: string;
  error?: string;
  createdName?: string;
};

export async function beginWorld(
  _prevState: BeginWorldState,
  formData: FormData
): Promise<BeginWorldState> {
  const name = String(formData.get("name") ?? "").trim();

  const supabase = await createClient();
  const result = await createWorld(supabase, { name });

  if (result.world) {
    revalidatePath("/");
    return { createdName: result.world.name };
  }
  if (result.refusal) {
    return { refusal: result.refusal };
  }
  return { error: result.error ?? "Something unexpected went wrong." };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/");
}
