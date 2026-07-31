"use client";

import { useActionState } from "react";
import { beginWorld, type BeginWorldState } from "@/app/(commons)/actions";

const initialState: BeginWorldState = {};

export function BeginWorld() {
  const [state, formAction, pending] = useActionState(beginWorld, initialState);

  return (
    <div>
      <form className="begin-world" action={formAction}>
        <input
          type="text"
          name="name"
          placeholder="Name the world"
          aria-label="World name"
          maxLength={80}
          required
        />
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Beginning…" : "Begin"}
        </button>
      </form>
      {state.refusal ? <p className="notice refusal">{state.refusal}</p> : null}
      {state.error ? (
        <p className="notice error">
          The node stumbled: {state.error}
        </p>
      ) : null}
      {state.createdName ? (
        <p className="notice success">
          {state.createdName} exists. It hangs in the constellation above.
        </p>
      ) : null}
    </div>
  );
}
