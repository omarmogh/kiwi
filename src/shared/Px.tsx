import { pxUrl } from "./pxicons";

/** A crisp pixel-art icon. `size` is the CSS size in px (16 = 1:1). */
export function Px({ id, size = 20, className }: { id: string; size?: number; className?: string }) {
  const scale = Math.max(1, Math.ceil((size * (window.devicePixelRatio || 1)) / 16));
  return <img className={`px ${className ?? ""}`} src={pxUrl(id, scale)} width={size} height={size} alt="" draggable={false} style={{ imageRendering: "pixelated" }} />;
}
