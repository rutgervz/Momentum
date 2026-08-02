"use client";

/* eslint-disable react-hooks/immutability --
   React Three Fiber's render loop is imperative by design: useFrame mutates
   the camera returned by useThree every frame. */

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { Vec3, WorldFull } from "@/lib/world/types";

// First-person walking: WASD or arrows to move, drag to look. The ground is
// flat at y 0 and the eye sits at 1.6m. Transforms are sent only while
// actually moving (idle avatars are silent), plus one rest message on stop.

const EYE_HEIGHT = 1.6;
const WALK_SPEED = 4; // m/s
const RUN_SPEED = 8;

export function spawnOf(world: WorldFull): Vec3 {
  const spawn = world.settings?.spawn?.p;
  return Array.isArray(spawn) && spawn.length === 3 ? (spawn as Vec3) : [0, 0, 8];
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, [contenteditable]") !== null
  );
}

export function LocalControls({
  world,
  sendTransform,
}: {
  world: WorldFull;
  sendTransform: (p: Vec3, ry: number) => void;
}) {
  const { camera, gl } = useThree();
  const keys = useRef<Set<string>>(new Set());
  const look = useRef({ yaw: 0, pitch: 0 });
  const wasMoving = useRef(false);

  useEffect(() => {
    const spawn = spawnOf(world);
    camera.position.set(spawn[0], EYE_HEIGHT, spawn[2]);
    camera.rotation.order = "YXZ";
    look.current = { yaw: 0, pitch: 0 }; // spawn faces negative z
  }, [camera, world]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      keys.current.add(e.code);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    const el = gl.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      look.current.yaw -= (e.clientX - lastX) * 0.004;
      look.current.pitch = Math.max(
        -1.2,
        Math.min(1.2, look.current.pitch - (e.clientY - lastY) * 0.004)
      );
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
  }, [gl]);

  useFrame((_, dt) => {
    const k = keys.current;
    const forward =
      (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) -
      (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    const strafe =
      (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) -
      (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);

    const { yaw, pitch } = look.current;
    camera.rotation.set(pitch, yaw, 0);

    const moving = forward !== 0 || strafe !== 0;
    if (moving) {
      const speed =
        (k.has("ShiftLeft") || k.has("ShiftRight") ? RUN_SPEED : WALK_SPEED) *
        Math.min(dt, 0.1);
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      camera.position.x += (-sin * forward + cos * strafe) * speed;
      camera.position.z += (-cos * forward + sin * strafe) * speed;
      camera.position.y = EYE_HEIGHT;
      sendTransform(
        [camera.position.x, 0, camera.position.z],
        yaw
      );
    } else if (wasMoving.current) {
      // One rest message so the last interpolated step lands exactly.
      sendTransform([camera.position.x, 0, camera.position.z], yaw);
    }
    wasMoving.current = moving;
  });

  return null;
}
