/**
 * Minimap background registry: the hook for the next phase.
 *
 * The tactical map draws everything in normalised 0..1 space (x → East,
 * y → North, origin at GRID `map.bounds.min`). To drop a real minimap behind
 * the canvas, add an entry here pointing at an image in `public/minimaps/`
 * and give the normalised rectangle that the image covers. No component
 * changes are needed: <TacticalMap> renders `<image>` under the grid layer.
 *
 * Use only assets you have the rights to ship. Never put GRID data here.
 */
export interface MinimapAsset {
  /** URL relative to the Vite public dir, for example "/minimaps/haven.png" */
  src: string;
  /** Normalised rectangle covered by the image (defaults to the full 0..1 square) */
  rect?: { x0: number; y0: number; x1: number; y1: number };
  /** Image rotation in degrees around its centre, for minimaps not drawn north-up */
  rotate?: number;
  opacity?: number;
}

export const MINIMAPS: Record<string, MinimapAsset> = {
  // haven: { src: "/minimaps/haven.png", opacity: 0.55 },
};

export function minimapFor(map: string | null | undefined): MinimapAsset | null {
  return (map && MINIMAPS[map.toLowerCase()]) || null;
}
