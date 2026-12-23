/** Keep the drawing buffer stable during navigation. Resizing it discards the frame. */
export function drawingPixelRatio(width: number, height: number, density: number, mobile: boolean) {
  const maxPixels = mobile ? 1_750_000 : 2_800_000;
  const budget = Math.sqrt(maxPixels / Math.max(1, width * height));
  return Math.max(1, Math.min(density, mobile ? 2.5 : 2, budget));
}
