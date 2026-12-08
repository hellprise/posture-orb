// Shared by the page and frameWorker: 32x24 grayscale FNV-1a hash of an image source.
const W = 32;
const H = 24;
let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;

export function hash32x24(source: CanvasImageSource): string {
  if (!ctx) {
    canvas = new OffscreenCanvas(W, H);
    ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no2d");
  }
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(source, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i += 4) {
    const g = Math.round((px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000);
    h = Math.imul(h ^ g, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
