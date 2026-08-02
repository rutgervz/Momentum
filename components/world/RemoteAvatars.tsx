"use client";

import { useRef, type MutableRefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { PresenceMember } from "@/lib/realtime/transport";
import type { Vec3 } from "@/lib/world/types";
import type { RemoteTransform } from "./WorldView";

// Other people, rendered from presence plus the transform broadcast. Movement
// arrives at 10 messages per second at most; interpolation (position lerp,
// yaw shortest-arc lerp) keeps it smooth.

export function RemoteAvatars({
  members,
  remoteTransforms,
  spawn,
}: {
  members: PresenceMember[];
  remoteTransforms: MutableRefObject<Map<string, RemoteTransform>>;
  spawn: Vec3;
}) {
  return (
    <>
      {members.map((member) => (
        <RemoteAvatar
          key={member.user_id}
          member={member}
          remoteTransforms={remoteTransforms}
          spawn={spawn}
        />
      ))}
    </>
  );
}

const PALETTE = ["#5abfbf", "#e8795d", "#9b8cff", "#e8c95d", "#6fd68b"];

function colorFor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

function lerpAngle(a: number, b: number, t: number): number {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

function RemoteAvatar({
  member,
  remoteTransforms,
  spawn,
}: {
  member: PresenceMember;
  remoteTransforms: MutableRefObject<Map<string, RemoteTransform>>;
  spawn: Vec3;
}) {
  const group = useRef<THREE.Group>(null);
  const initialized = useRef(false);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const target = remoteTransforms.current.get(member.user_id);
    const tp = target?.p ?? spawn;
    const tr = target?.ry ?? 0;
    if (!initialized.current) {
      g.position.set(tp[0], tp[1], tp[2]);
      g.rotation.y = tr;
      initialized.current = true;
      return;
    }
    // Exponential damping is frame-rate independent and settles fast enough
    // to track a walk at 10 updates per second.
    const t = 1 - Math.exp(-12 * dt);
    g.position.lerp(new THREE.Vector3(tp[0], tp[1], tp[2]), t);
    g.rotation.y = lerpAngle(g.rotation.y, tr, t);
  });

  const color = colorFor(member.user_id);

  return (
    <group ref={group}>
      <mesh position={[0, 0.9, 0]}>
        <capsuleGeometry args={[0.3, 1.0, 6, 16]} />
        <meshStandardMaterial color={color} />
      </mesh>
      <mesh position={[0, 1.62, 0.22]}>
        <sphereGeometry args={[0.08, 12, 8]} />
        <meshStandardMaterial color="#0d1420" />
      </mesh>
      <Html
        position={[0, 2.1, 0]}
        center
        distanceFactor={14}
        className="world-label avatar-label"
        occlude={false}
      >
        {member.display_name}
      </Html>
    </group>
  );
}
