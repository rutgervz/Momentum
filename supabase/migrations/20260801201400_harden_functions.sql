-- Momentum Phase 0, migration 4: function hardening (Supabase security advisors).
-- Trigger functions are not API surface; governance functions answer only to the
-- signed in. world_id_from_topic gets a pinned, empty search_path.
-- has_right and can_create_world stay executable by authenticated on purpose:
-- spec section 8 wants governance explainable from the UI.

alter function public.world_id_from_topic(text) set search_path = '';

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.grant_creator_steward() from public, anon, authenticated;
revoke execute on function public.broadcast_world_changes() from public, anon, authenticated;

revoke execute on function public.has_right(uuid, uuid, uuid, public.right_t) from public, anon;
revoke execute on function public.can_create_world(uuid) from public, anon;
revoke execute on function public.world_id_from_topic(text) from public, anon;
