"use client";

import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Grid, Stars, Text } from "@react-three/drei";
import * as THREE from "three";
import type { WorldObject } from "@/lib/world";
import type { PresenceEntry } from "@/lib/realtime/transport";

// The world viewer: dark water-like ground, luminous objects, avatars as
// glowing capsules with name labels. Movement is WASD plus drag-to-look.

export type AvatarTargets = MutableRefObject<
  Map<string, { p: [number, number, number]; ry: number }>
>;

const AVATAR_COLORS = ["#5abfbf", "#e8795d", "#9b8cff", "#7fd4a3", "#e0c368"];

function avatarColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

const SKY = {
  night: { bg: "#070b12", stars: 3000, fog: "#070b12" },
  dawn: { bg: "#231733", stars: 800, fog: "#2a1e3f" },
  dusk: { bg: "#150f22", stars: 1600, fog: "#1b1430" },
  void: { bg: "#04050a", stars: 300, fog: "#04050a" },
  sea: { bg: "#081820", stars: 1200, fog: "#0a1e28" },
} as const;

type SkyPresetName = keyof typeof SKY;

function skyOf(preset: string | undefined): (typeof SKY)[SkyPresetName] {
  return SKY[(preset as SkyPresetName) ?? "night"] ?? SKY.night;
}

function ObjectMesh({ object }: { object: WorldObject }) {
  const { transform, geometry, appearance, kind } = object;
  const color = appearance.color ?? "#8b98ab";
  const emissive = appearance.emissive ?? (appearance.glow ? color : "#000000");
  const opacity = appearance.opacity ?? 1;
  const label = appearance.label ?? (kind === "zone" ? object.name : undefined);

  const labelY = 0.7 * (transform.s[1] || 1) + 0.6;
  const invisible = kind === "zone" && !appearance.color;

  return (
    <group
      position={transform.p}
      rotation={transform.r}
    >
      {!invisible && geometry.type === "text" ? (
        <Text
          fontSize={0.5 * (transform.s[1] || 1)}
          color={color}
          anchorX="center"
          anchorY="middle"
          maxWidth={8}
        >
          {geometry.text ?? object.name}
        </Text>
      ) : null}
      {!invisible && geometry.type !== "text" ? (
        <mesh scale={transform.s} castShadow>
          {geometry.type === "sphere" ? (
            <sphereGeometry args={[0.5, 24, 24]} />
          ) : geometry.type === "cylinder" ? (
            <cylinderGeometry args={[0.5, 0.5, 1, 24]} />
          ) : geometry.type === "cone" ? (
            <coneGeometry args={[0.5, 1, 24]} />
          ) : geometry.type === "torus" ? (
            <torusGeometry args={[0.5, 0.15, 16, 48]} />
          ) : geometry.type === "plane" ? (
            <planeGeometry args={[1, 1]} />
          ) : (
            <boxGeometry args={[1, 1, 1]} />
          )}
          <meshStandardMaterial
            color={color}
            emissive={emissive}
            emissiveIntensity={appearance.glow ? 1.1 : 0.45}
            transparent={opacity < 1}
            opacity={opacity}
            roughness={0.6}
            metalness={0.1}
            side={geometry.type === "plane" ? THREE.DoubleSide : THREE.FrontSide}
          />
        </mesh>
      ) : null}
      {label ? (
        <Billboard position={[0, labelY, 0]}>
          <Text fontSize={0.28} color="#8b98ab" anchorX="center" anchorY="middle">
            {label}
          </Text>
        </Billboard>
      ) : null}
    </group>
  );
}

const tmpTarget = new THREE.Vector3();

function shortestAngle(from: number, to: number): number {
  return ((to - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

function Avatar({
  entry,
  targets,
}: {
  entry: PresenceEntry;
  targets: AvatarTargets;
}) {
  const group = useRef<THREE.Group>(null);
  const color = avatarColor(entry.user_id);

  useFrame((_, dt) => {
    const g = group.current;
    const target = targets.current.get(entry.user_id);
    if (!g || !target) return;
    const k = Math.min(1, dt * 8);
    tmpTarget.set(target.p[0], target.p[1], target.p[2]);
    g.position.lerp(tmpTarget, k);
    g.rotation.y += shortestAngle(g.rotation.y, target.ry) * k;
  });

  return (
    <group ref={group} position={[0, 1.6, 6]}>
      <mesh position={[0, -0.5, 0]}>
        <capsuleGeometry args={[0.24, 0.8, 6, 16]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.55}
          roughness={0.4}
        />
      </mesh>
      <Billboard position={[0, 0.55, 0]}>
        <Text fontSize={0.24} color="#e8eef7" anchorX="center" anchorY="middle">
          {entry.display_name}
        </Text>
      </Billboard>
    </group>
  );
}

const MOVE_KEYS = new Set([
  "w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift",
]);

function PlayerRig({
  spawn,
  onMove,
}: {
  spawn: { p: [number, number, number]; ry: number };
  onMove: (t: { p: [number, number, number]; ry: number }) => void;
}) {
  const { camera, gl } = useThree();
  const keys = useRef<Set<string>>(new Set());
  const yaw = useRef(spawn.ry);
  const pitch = useRef(0);
  const dragging = useRef(false);

  useEffect(() => {
    camera.position.set(spawn.p[0], spawn.p[1], spawn.p[2]);
    camera.rotation.set(0, spawn.ry, 0, "YXZ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      return Boolean(
        el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)
      );
    };
    const down = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!isTyping(e) && MOVE_KEYS.has(key)) {
        if (key.startsWith("arrow")) e.preventDefault();
        keys.current.add(key);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const clearKeys = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", clearKeys);

    const el = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
      dragging.current = true;
      el.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging.current) return;
      yaw.current -= e.movementX * 0.0042;
      pitch.current = Math.max(-1.2, Math.min(1.2, pitch.current - e.movementY * 0.0032));
    };
    const onPointerUp = () => {
      dragging.current = false;
    };
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", clearKeys);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
    };
  }, [gl]);

  // Imperative mutation of the three.js camera inside useFrame is the intended
  // React Three Fiber pattern; the react-hooks immutability rule cannot see that.
  /* eslint-disable react-hooks/immutability */
  useFrame((_, dt) => {
    const k = keys.current;
    const speed = (k.has("shift") ? 8 : 4) * Math.min(dt, 0.05);
    let forward = 0;
    let strafe = 0;
    if (k.has("w") || k.has("arrowup")) forward += 1;
    if (k.has("s") || k.has("arrowdown")) forward -= 1;
    if (k.has("a") || k.has("arrowleft")) strafe -= 1;
    if (k.has("d") || k.has("arrowright")) strafe += 1;

    if (forward !== 0 || strafe !== 0) {
      const sin = Math.sin(yaw.current);
      const cos = Math.cos(yaw.current);
      camera.position.x += (-sin * forward + cos * strafe) * speed;
      camera.position.z += (-cos * forward - sin * strafe) * speed;
    }
    camera.position.y = 1.6;
    camera.rotation.set(pitch.current, yaw.current, 0, "YXZ");

    // The transport quantizes and throttles; idle frames send nothing.
    onMove({
      p: [camera.position.x, camera.position.y, camera.position.z],
      ry: yaw.current,
    });
  });
  /* eslint-enable react-hooks/immutability */

  return null;
}

export function WorldCanvas({
  objects,
  presence,
  selfId,
  targets,
  skyboxPreset,
  spawn,
  onMove,
}: {
  objects: WorldObject[];
  presence: PresenceEntry[];
  selfId: string;
  targets: AvatarTargets;
  skyboxPreset: string | undefined;
  spawn: { p: [number, number, number]; ry: number };
  onMove: (t: { p: [number, number, number]; ry: number }) => void;
}) {
  const sky = skyOf(skyboxPreset);
  const others = useMemo(
    () => presence.filter((p) => p.user_id !== selfId),
    [presence, selfId]
  );

  return (
    <Canvas camera={{ fov: 70, near: 0.1, far: 500 }} dpr={[1, 2]}>
      <color attach="background" args={[sky.bg]} />
      <fog attach="fog" args={[sky.fog, 30, 160]} />
      <ambientLight intensity={0.45} />
      <directionalLight position={[8, 20, 6]} intensity={0.6} color="#9bb8ff" />
      <Stars radius={220} depth={60} count={sky.stars} factor={3.5} fade speed={0.4} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <circleGeometry args={[180, 64]} />
        <meshStandardMaterial color="#0a141f" roughness={0.85} metalness={0.25} />
      </mesh>
      <Grid
        position={[0, 0, 0]}
        args={[360, 360]}
        cellSize={2}
        sectionSize={10}
        cellColor="#13202e"
        sectionColor="#1b2c3d"
        fadeDistance={90}
        fadeStrength={2}
      />

      {objects.map((o) => (
        <ObjectMesh key={o.id} object={o} />
      ))}
      {others.map((p) => (
        <Avatar key={p.user_id} entry={p} targets={targets} />
      ))}
      <PlayerRig spawn={spawn} onMove={onMove} />
    </Canvas>
  );
}
