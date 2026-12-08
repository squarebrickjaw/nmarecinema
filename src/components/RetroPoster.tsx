/**
 * Retro Poster Renderer (`RetroPoster`)
 *
 * Displays a film poster in either:
 *   - `snes_16bit`: Client-side `<canvas>` downscale (`112x168`) with 4x4 Bayer
 *     ordered dithering across a 24-color palette + scanlines.
 *   - `original`: Unmodified poster image.
 *
 * External HTTPS poster URLs are routed through `/api/poster-proxy` so `<canvas>`
 * pixel reads never hit browser CORS tainting. Renders a VHS cassette fallback card
 * when no poster URL is provided or loading fails.
 */

import { Film } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatCopy, strings } from '../locales';
import type { PosterRenderMode } from '../types';

interface RetroPosterProps {
  src?: string;
  title: string;
  year?: number | null;
  mode: PosterRenderMode;
  className?: string;
}

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const SNES_PALETTE: Array<[number, number, number]> = [
  [15, 13, 22],
  [28, 25, 42],
  [48, 41, 68],
  [78, 69, 106],
  [124, 114, 156],
  [184, 174, 206],
  [243, 238, 226],
  [54, 15, 26],
  [114, 22, 42],
  [186, 36, 66],
  [239, 83, 108],
  [64, 34, 14],
  [128, 68, 20],
  [198, 118, 24],
  [245, 176, 48],
  [253, 228, 132],
  [18, 44, 36],
  [32, 86, 62],
  [54, 156, 98],
  [136, 224, 132],
  [22, 46, 78],
  [44, 92, 148],
  [92, 162, 218],
  [168, 216, 240],
];

const processedCache = new Map<string, string>();

function nearestPaletteColor(
  r: number,
  g: number,
  b: number,
  palette: Array<[number, number, number]>
): [number, number, number] {
  let best = palette[0];
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const [pr, pg, pb] = palette[i];
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const dist = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (dist < bestDist) {
      bestDist = dist;
      best = palette[i];
    }
  }
  return best;
}

function resolveImageSrc(rawSrc: string): string {
  if (rawSrc.startsWith('/')) return rawSrc;
  if (rawSrc.startsWith('https://')) {
    return `/api/poster-proxy?url=${encodeURIComponent(rawSrc)}`;
  }
  return '';
}

function renderRetroBitmap(
  img: HTMLImageElement,
  _mode: Exclude<PosterRenderMode, 'original'>
): string {
  const virtualW = 112;
  const virtualH = 168;
  const palette = SNES_PALETTE;
  const ditherStrength = 38;

  const canvas = document.createElement('canvas');
  canvas.width = virtualW;
  canvas.height = virtualH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return img.src;

  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const targetRatio = virtualW / virtualH;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else if (imgRatio < targetRatio) {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, virtualW, virtualH);

  const imageData = ctx.getImageData(0, 0, virtualW, virtualH);
  const data = imageData.data;

  for (let y = 0; y < virtualH; y += 1) {
    for (let x = 0; x < virtualW; x += 1) {
      const idx = (y * virtualW + x) * 4;
      const threshold = (BAYER_4X4[y & 3][x & 3] / 16 - 0.5) * ditherStrength;
      const r = Math.min(255, Math.max(0, data[idx] + threshold));
      const g = Math.min(255, Math.max(0, data[idx + 1] + threshold));
      const b = Math.min(255, Math.max(0, data[idx + 2] + threshold));
      const [pr, pg, pb] = nearestPaletteColor(r, g, b, palette);
      data[idx] = pr;
      data[idx + 1] = pg;
      data[idx + 2] = pb;
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export function RetroPoster({ src, title, year, mode, className = '' }: RetroPosterProps) {
  const safeSrc = src ? resolveImageSrc(src) : '';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [renderedSrc, setRenderedSrc] = useState<string>('');
  const [failed, setFailed] = useState<boolean>(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [safeSrc]);

  useEffect(() => {
    setFailed(false);
    if (!safeSrc || !inView) {
      return;
    }

    if (mode === 'original') {
      setRenderedSrc(safeSrc);
      return;
    }

    const cacheKey = `${safeSrc}::${mode}`;
    const cached = processedCache.get(cacheKey);
    if (cached) {
      setRenderedSrc(cached);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      try {
        const resultUrl = renderRetroBitmap(img, mode);
        if (processedCache.size > 240) {
          const firstKey = processedCache.keys().next().value;
          if (firstKey) processedCache.delete(firstKey);
        }
        processedCache.set(cacheKey, resultUrl);
        setRenderedSrc(resultUrl);
      } catch {
        setRenderedSrc(safeSrc);
      }
    };
    img.onerror = () => {
      if (!cancelled) setFailed(true);
    };
    img.src = safeSrc;

    return () => {
      cancelled = true;
    };
  }, [safeSrc, mode, inView]);

  if (!safeSrc || failed) {
    return (
      <div
        ref={containerRef}
        className={`relative overflow-hidden snes-inset flex flex-col justify-between p-3 select-none bg-gradient-to-b from-[#231F36] via-[#171424] to-[#100E19] ${className}`}
      >
        <div className="flex items-center justify-between text-[11px] font-mono text-[#A39EC2] border-b border-[#342F50] pb-1.5">
          <span>{strings.posterModes.fallbackTopLeft}</span>
          <span className="tabular-nums">{year ?? strings.posterModes.fallbackTopRightDefault}</span>
        </div>
        <div className="my-auto py-2 flex flex-col items-center text-center gap-2">
          <Film className="w-6 h-6 text-[#F59E0B]/80" aria-hidden="true" />
          <span className="font-display text-xs leading-snug text-[#F3EFE6] line-clamp-3">
            {title}
          </span>
        </div>
        <div className="h-1.5 w-full bg-gradient-to-r from-[#E11D48] via-[#F59E0B] to-[#6B6399] opacity-80" />
      </div>
    );
  }

  return (
    <div ref={containerRef} className={`relative overflow-hidden bg-[#0E0D15] ${className}`}>
      {renderedSrc ? (
        <img
          src={renderedSrc}
          alt={formatCopy(strings.posterModes.posterAlt, { title })}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover ${
            mode === 'original' ? '' : 'pixelated-img'
          }`}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center p-2 text-center bg-[#171424]">
          <span className="font-display text-[10px] text-[#A39EC2] line-clamp-3">{title}</span>
        </div>
      )}
      {mode !== 'original' && renderedSrc && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-25 crt-scanlines"
        />
      )}
    </div>
  );
}
