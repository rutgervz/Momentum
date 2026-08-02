import type { Skybox } from "./types";

// Bundled skyboxes are gradient environments: no assets, no network, and they
// degrade to nothing. Blockade Labs generation slots in at Phase 2 behind the
// same worlds.skybox column.

export type SkyboxColors = {
  top: string;
  horizon: string;
  bottom: string;
  stars: boolean;
};

export const SKYBOX_PRESETS: Record<string, SkyboxColors> = {
  dawn: { top: "#2b3a67", horizon: "#e8795d", bottom: "#3a2f3d", stars: false },
  day: { top: "#3d6fb4", horizon: "#a8c8e8", bottom: "#7d9c76", stars: false },
  dusk: { top: "#1b2138", horizon: "#9b8cff", bottom: "#141220", stars: true },
  night: { top: "#05070f", horizon: "#16233a", bottom: "#030408", stars: true },
  void: { top: "#0a0a0f", horizon: "#241f36", bottom: "#060608", stars: true },
};

export const DEFAULT_SKYBOX_PRESET = "dusk";

export function resolveSkybox(skybox: Skybox | null | undefined): SkyboxColors {
  if (skybox && skybox.kind === "gradient") {
    return {
      top: skybox.top,
      horizon: skybox.horizon,
      bottom: skybox.bottom,
      stars: false,
    };
  }
  if (skybox && skybox.kind === "preset" && SKYBOX_PRESETS[skybox.name]) {
    return SKYBOX_PRESETS[skybox.name];
  }
  // 'generated' rendering arrives with Phase 2; until then the preset default
  // keeps generated worlds walkable rather than black.
  return SKYBOX_PRESETS[DEFAULT_SKYBOX_PRESET];
}
