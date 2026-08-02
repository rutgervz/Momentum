"use client";

import { Canvas } from "@react-three/fiber";
import type { MutableRefObject } from "react";
import type { PresenceMember } from "@/lib/realtime/transport";
import { resolveSkybox } from "@/lib/world/skybox";
import type { Skybox, Vec3, WorldFull, WorldObject } from "@/lib/world/types";
import type { RemoteTransform } from "./WorldView";
import { SkyDome } from "./SkyDome";
import { ObjectTree } from "./ObjectTree";
import { RemoteAvatars } from "./RemoteAvatars";
import { LocalControls, spawnOf } from "./LocalControls";

export function WorldCanvas({
  world,
  skybox,
  objects,
  members,
  remoteTransforms,
  sendTransform,
}: {
  world: WorldFull;
  skybox: Skybox;
  objects: WorldObject[];
  members: PresenceMember[];
  remoteTransforms: MutableRefObject<Map<string, RemoteTransform>>;
  sendTransform: (p: Vec3, ry: number) => void;
}) {
  const colors = resolveSkybox(skybox);
  const spawn = spawnOf(world);

  return (
    <Canvas
      className="world-canvas"
      camera={{ position: [spawn[0], 1.6, spawn[2]], fov: 70, near: 0.1, far: 900 }}
    >
      <SkyDome colors={colors} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[12, 20, 8]} intensity={1.1} />
      <hemisphereLight args={[colors.top, colors.bottom, 0.35]} />

      {/* The ground plane at y 0. */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.01, 0]}>
        <circleGeometry args={[120, 64]} />
        <meshStandardMaterial color="#141a24" />
      </mesh>
      <gridHelper
        args={[240, 120, "#233045", "#1a2331"]}
        position={[0, 0.001, 0]}
      />

      <ObjectTree objects={objects} />
      <RemoteAvatars
        members={members}
        remoteTransforms={remoteTransforms}
        spawn={spawn}
      />
      <LocalControls world={world} sendTransform={sendTransform} />
    </Canvas>
  );
}
