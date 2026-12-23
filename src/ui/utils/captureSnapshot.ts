import type { MilestoneStageIndex } from '@/contracts';

export const STAGE_TRACK_STEPS: Readonly<
  Record<MilestoneStageIndex, { roman: string; labelRu: string; share: string }>
> = {
  1: { roman: 'I', labelRu: 'Фундамент', share: '15%' },
  2: { roman: 'II', labelRu: 'Стены', share: '45%' },
  3: { roman: 'III', labelRu: 'Контур', share: '25%' },
  4: { roman: 'IV', labelRu: 'Под ключ', share: '15%' },
};

export function captureWebglCanvasSnapshot(): string | null {
  if (typeof window !== 'undefined') {
    try {
      const hookSnapshot = (
        window as unknown as { __captureKedrSnapshot?: () => string | null }
      ).__captureKedrSnapshot?.();
      if (typeof hookSnapshot === 'string' && hookSnapshot.startsWith('data:image/')) {
        return hookSnapshot;
      }
    } catch {
      // Fall back to direct canvas capture
    }
  }

  if (typeof document === 'undefined') {
    return null;
  }

  try {
    const canvas =
      document.querySelector<HTMLCanvasElement>('#kedr-webgl-canvas canvas') ??
      document.querySelector<HTMLCanvasElement>('canvas');
    if (!canvas || typeof canvas.toDataURL !== 'function') {
      return null;
    }
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.startsWith('data:image/') ? dataUrl : null;
  } catch {
    return null;
  }
}
