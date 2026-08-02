import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  enterWorld,
  getWorldBySlug,
  listObjects,
  listRecentEvents,
} from "@/lib/world";
import { WorldViewClient } from "@/components/world/WorldViewLoader";

// The world page: 3D canvas plus the chat panel. The server side fetches the
// snapshot under the visitor's own JWT; entering an open world grants Enter
// on first visit, and everything after hydration flows over realtime.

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
  if (!user) redirect("/");

  const world = await getWorldBySlug(supabase, slug);
  if (!world) notFound();

  const entered = await enterWorld(supabase, world.id);
  if (!entered) {
    return (
      <main className="commons">
        <section className="hero">
          <h1>{world.name}</h1>
          <p>
            This world&apos;s door is closed: entry is by invitation. Ask one of
            its stewards to grant you Enter.
          </p>
          <Link href="/" className="button">
            Back to the commons
          </Link>
        </section>
      </main>
    );
  }

  const [objects, events, { data: profile }] = await Promise.all([
    listObjects(supabase, world.id),
    listRecentEvents(supabase, world.id),
    supabase
      .from("profiles")
      .select("display_name, avatar")
      .eq("id", user.id)
      .single(),
  ]);

  const avatar = (profile?.avatar ?? {}) as { image_url?: string };

  return (
    <WorldViewClient
      world={world}
      self={{
        user_id: user.id,
        display_name: profile?.display_name ?? "Wanderer",
        image_url: avatar.image_url,
      }}
      initialObjects={objects}
      initialEvents={events}
    />
  );
}
