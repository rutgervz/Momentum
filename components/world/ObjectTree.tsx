"use client";

import { Component, Suspense, useMemo, type ReactNode } from "react";
import { Html, Text, useGLTF } from "@react-three/drei";
import type { WorldObject } from "@/lib/world/types";

// Renders the object tree. Transforms are relative to the parent, so the tree
// nests as groups: moving a zone moves everything inside it.

export function ObjectTree({ objects }: { objects: WorldObject[] }) {
  const byParent = useMemo(() => {
    const map = new Map<string | null, WorldObject[]>();
    const ids = new Set(objects.map((o) => o.id));
    for (const o of objects) {
      // A child whose parent has not arrived yet (mid-broadcast) renders at
      // the root rather than not at all.
      const key = o.parent_id && ids.has(o.parent_id) ? o.parent_id : null;
      const list = map.get(key) ?? [];
      list.push(o);
      map.set(key, list);
    }
    return map;
  }, [objects]);

  return <>{renderChildren(byParent, null)}</>;
}

function renderChildren(
  byParent: Map<string | null, WorldObject[]>,
  parentId: string | null
): ReactNode {
  return (byParent.get(parentId) ?? []).map((o) => (
    <ObjectNode key={o.id} object={o}>
      {renderChildren(byParent, o.id)}
    </ObjectNode>
  ));
}

function ObjectNode({
  object,
  children,
}: {
  object: WorldObject;
  children: ReactNode;
}) {
  const { p, r, s } = object.transform;
  return (
    <group position={p} rotation={r} scale={s}>
      {/* Zones are invisible groupings: only their children and label render. */}
      {object.kind !== "zone" ? <ObjectMesh object={object} /> : null}
      {object.appearance.label ? (
        <Html
          position={[0, labelHeight(object), 0]}
          center
          distanceFactor={12}
          className="world-label"
          occlude={false}
        >
          {object.appearance.label}
        </Html>
      ) : null}
      {children}
    </group>
  );
}

function labelHeight(object: WorldObject): number {
  if (object.kind === "zone") return 2.4;
  return object.geometry.type === "plane" ? 0.6 : 1.2;
}

function ObjectMesh({ object }: { object: WorldObject }) {
  const { geometry, appearance } = object;

  if (geometry.type === "text") {
    return (
      <Text
        fontSize={0.5}
        color={appearance.color ?? "#e8eef7"}
        anchorX="center"
        anchorY="middle"
        maxWidth={8}
      >
        {geometry.text ?? object.name}
      </Text>
    );
  }

  if (geometry.type === "gltf") {
    if (!geometry.asset_url) return <FallbackMesh />;
    return (
      <ModelErrorBoundary>
        <Suspense fallback={<FallbackMesh />}>
          <GltfModel url={geometry.asset_url} />
        </Suspense>
      </ModelErrorBoundary>
    );
  }

  const material = (
    <meshStandardMaterial
      color={appearance.color ?? "#8b98ab"}
      emissive={appearance.emissive ?? (appearance.glow ? appearance.color ?? "#5abfbf" : "#000000")}
      emissiveIntensity={appearance.glow || appearance.emissive ? 0.9 : 0}
      transparent={appearance.opacity !== undefined && appearance.opacity < 1}
      opacity={appearance.opacity ?? 1}
    />
  );

  switch (geometry.type) {
    case "sphere":
      return <mesh>{material}<sphereGeometry args={[0.5, 32, 16]} /></mesh>;
    case "cylinder":
      return <mesh>{material}<cylinderGeometry args={[0.5, 0.5, 1, 24]} /></mesh>;
    case "cone":
      return <mesh>{material}<coneGeometry args={[0.5, 1, 24]} /></mesh>;
    case "torus":
      return <mesh>{material}<torusGeometry args={[0.5, 0.15, 16, 48]} /></mesh>;
    case "plane":
      return (
        <mesh rotation-x={-Math.PI / 2}>{material}<planeGeometry args={[1, 1]} /></mesh>
      );
    case "box":
    default:
      return <mesh>{material}<boxGeometry args={[1, 1, 1]} /></mesh>;
  }
}

function GltfModel({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  return <primitive object={scene.clone()} />;
}

function FallbackMesh() {
  return (
    <mesh>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#3a4458" wireframe />
    </mesh>
  );
}

// A model URL that fails to load must not take the whole canvas down.
class ModelErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <FallbackMesh /> : this.props.children;
  }
}
