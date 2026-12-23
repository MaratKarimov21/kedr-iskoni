/**
 * Some Android WebGL implementations draw a valid backbuffer yet publish a
 * transparent surface to the browser. Probe three vertical points once before
 * revealing the village. Avoid vendor/UA detection and per-frame copies on working GPUs.
 */
export function needsCanvasCopy(gl: WebGLRenderingContext): boolean {
  try {
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (w < 4 || h < 4) return false;

    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;

    const x = w >> 1;
    const sampleYs = [h >> 2, h >> 1, (h * 3) >> 2];
    const pixel = new Uint8Array(4);

    let litBackbufferSamples = 0;
    let litCompositedSamples = 0;

    for (const y of sampleYs) {
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const backSum = pixel[0] + pixel[1] + pixel[2];
      if (pixel[3] !== 255 || backSum <= 24) {
        continue;
      }
      litBackbufferSamples += 1;

      ctx.clearRect(0, 0, 1, 1);
      ctx.drawImage(gl.canvas, x, h - y - 1, 1, 1, 0, 0, 1, 1);
      const copy = ctx.getImageData(0, 0, 1, 1).data;
      if (copy[3] > 0 && copy[0] + copy[1] + copy[2] > 0) {
        litCompositedSamples += 1;
      }
    }

    return litBackbufferSamples > 0 && litCompositedSamples === 0;
  } catch {
    return false;
  }
}

/** Reuse one CPU buffer only for a browser that failed the presentation test. */
export function createCanvasCopy(gl: WebGLRenderingContext, target: HTMLCanvasElement) {
  const ctx = target.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  let frame: ImageData;
  let bytes: Uint8Array<ArrayBuffer>;
  return () => {
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!frame || frame.width !== w || frame.height !== h) {
      target.width = w;
      target.height = h;
      frame = ctx.createImageData(w, h);
      bytes = new Uint8Array(frame.data.buffer);
    }
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    ctx.putImageData(frame, 0, 0);
    target.hidden = false;
  };
}

/** WebGL pixels start at the bottom. The live view uses a CSS flip. */
export function snapshotFromCopy(source: HTMLCanvasElement): string | null {
  const image = document.createElement('canvas');
  image.width = source.width;
  image.height = source.height;
  const ctx = image.getContext('2d');
  if (!ctx) return null;
  ctx.translate(0, image.height);
  ctx.scale(1, -1);
  ctx.drawImage(source, 0, 0);
  return image.toDataURL('image/png');
}
