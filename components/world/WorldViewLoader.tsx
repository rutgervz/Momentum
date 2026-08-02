"use client";

import dynamic from "next/dynamic";

// The 3D view touches WebGL and window at module level, so it loads only in
// the browser. The server page renders the shell and passes the snapshot.
export const WorldViewClient = dynamic(
  () => import("./WorldView").then((m) => m.WorldView),
  {
    ssr: false,
    loading: () => (
      <div className="world-loading">
        <p>Stepping through…</p>
      </div>
    ),
  }
);
