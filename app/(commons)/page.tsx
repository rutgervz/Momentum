import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { listVisibleWorlds } from "@/lib/world";
import { BeginWorld } from "@/components/commons/BeginWorld";
import { SignInWithGoogle } from "@/components/commons/SignInWithGoogle";
import { signOut } from "./actions";

// The commons: the constellation of worlds on this node. Phase 0 renders the
// empty sky; worlds appear here as they are begun.
export default async function CommonsPage({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string }>;
}) {
  const { auth_error } = await searchParams;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <main className="commons">
        <section className="hero">
          <h1>Momentum</h1>
          <p>
            A conversation with Claude becomes a place. Describe a world, walk
            it together, fork it into what-ifs.
          </p>
          <SignInWithGoogle />
          {auth_error ? (
            <p className="notice error">
              Signing in did not complete. Try again, and if it keeps failing,
              tell the node steward.
            </p>
          ) : null}
        </section>
      </main>
    );
  }

  const [{ data: nodeRows }, { data: profile }, worlds] = await Promise.all([
    supabase.from("node").select("name, creation_policy").limit(1),
    supabase
      .from("profiles")
      .select("handle, display_name")
      .eq("id", user.id)
      .single(),
    listVisibleWorlds(supabase),
  ]);

  const node = nodeRows?.[0] ?? null;

  return (
    <main className="commons">
      <header className="masthead">
        <h1>
          <span className="node-name">{node?.name ?? "Momentum"}</span>
        </h1>
        <div className="whoami">
          <span>{profile?.display_name ?? user.email}</span>
          <form action={signOut}>
            <button type="submit" className="button quiet">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <section className="worlds">
        <h2>The constellation</h2>
        {worlds.length === 0 ? (
          <div className="empty-constellation">
            <p>The sky over this node is still dark.</p>
            <p>Begin the first world below and it will appear here.</p>
          </div>
        ) : (
          <ul className="world-grid">
            {worlds.map((world) => (
              <li key={world.id}>
                <Link href={`/w/${world.slug}`}>
                  <article className="world-card">
                    <h3>{world.name}</h3>
                    {world.description ? <p>{world.description}</p> : null}
                    <span className="slug">/w/{world.slug}</span>
                  </article>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="begin">
        <h2>Begin a world</h2>
        <BeginWorld />
      </section>

      <footer className="colophon">
        <p>Momentum. Chat is the creation surface.</p>
      </footer>
    </main>
  );
}
