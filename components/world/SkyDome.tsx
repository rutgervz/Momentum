"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { Stars } from "@react-three/drei";
import type { SkyboxColors } from "@/lib/world/skybox";

// The bundled sky: a three-color gradient painted on the inside of a far
// sphere, with stars for the darker presets. No assets, no network.

const VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 top;
  uniform vec3 horizon;
  uniform vec3 bottom;
  varying vec3 vWorld;
  void main() {
    float h = normalize(vWorld).y;
    vec3 color = h >= 0.0
      ? mix(horizon, top, pow(h, 0.6))
      : mix(horizon, bottom, pow(-h, 0.8));
    gl_FragColor = vec4(color, 1.0);
  }
`;

export function SkyDome({ colors }: { colors: SkyboxColors }) {
  const uniforms = useMemo(
    () => ({
      top: { value: new THREE.Color(colors.top) },
      horizon: { value: new THREE.Color(colors.horizon) },
      bottom: { value: new THREE.Color(colors.bottom) },
    }),
    [colors.top, colors.horizon, colors.bottom]
  );

  return (
    <>
      <mesh>
        <sphereGeometry args={[600, 32, 16]} />
        <shaderMaterial
          key={`${colors.top}${colors.horizon}${colors.bottom}`}
          side={THREE.BackSide}
          depthWrite={false}
          uniforms={uniforms}
          vertexShader={VERTEX}
          fragmentShader={FRAGMENT}
        />
      </mesh>
      {colors.stars ? (
        <Stars radius={400} depth={80} count={2400} factor={6} fade speed={0.4} />
      ) : null}
    </>
  );
}
