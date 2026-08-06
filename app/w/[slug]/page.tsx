import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  getGovernance,
  getRecentEvents,
  getWorldBySlug,
  getWorldObjects,
} from "@/lib/world";
import { WorldClient } from "@/components/world/WorldClient";

// The world page: 3D canvas plus the creation chat. RLS decides entry — a
// world this person may not see simply does not exist here.
export default async function WorldPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/");
  }

  const world = await getWorldBySlug(supabase, slug);
  if (!world) {
    return (
      <main className="commons">
        <section className="hero">
          <h1>Not here</h1>
          <p>
            This world does not exist, or it is not open to you yet. Ask its
            steward for an Enter grant, then walk in.
          </p>
          <Link href="/" className="button primary">
            Back to the commons
          </Link>
        </section>
      </main>
    );
  }

  const [objects, events, gov, { data: profile }] = await Promise.all([
    getWorldObjects(supabase, world.id),
    getRecentEvents(supabase, world.id),
    getGovernance(supabase, world.id, user.id),
    supabase
      .from("profiles")
      .select("display_name, handle")
      .eq("id", user.id)
      .single(),
  ]);

  return (
    <WorldClient
      world={world}
      initialObjects={objects}
      initialEvents={events}
      gov={gov}
      userId={user.id}
      displayName={profile?.display_name ?? user.email ?? "someone"}
      handle={profile?.handle ?? "someone"}
    />
  );
}
