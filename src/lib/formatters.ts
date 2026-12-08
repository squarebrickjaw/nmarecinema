/**
 * Shared Pure Formatting & Normalization Helpers
 *
 * Used by both the React frontend and the Node backend (`server/movieLookup.ts`,
 * `server/driveArchive.ts`). Keep this file free of DOM, Vite, or Node-only APIs
 * and use standard erasable TypeScript so Node 22+ can execute it directly.
 */

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

const AUTHOR_PALETTE = [
  '#FBBF24', // Warm amber
  '#F87171', // Coral crimson
  '#60A5FA', // Soft CRT blue
  '#34D399', // Ectoplasm mint
  '#C084FC', // Midnight lilac
  '#FB923C', // Jack-o-lantern orange
  '#2DD4BF', // Bayou teal
  '#F472B6', // Bubblegum VHS
] as const;

/**
 * Single-pass HTML entity decoder for numeric (`&#039;`, `&#x27;`) and common
 * named entities (`&amp;`, `&quot;`, etc.). Safe against double-decoding `&amp;lt;`.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  return input.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|([a-zA-Z]{2,10}));/g,
    (full, dec, hex, named) => {
      if (dec) {
        const code = Number.parseInt(dec, 10);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
      }
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
      }
      if (named) {
        const mapped = NAMED_HTML_ENTITIES[named.toLowerCase()];
        if (mapped !== undefined) return mapped;
      }
      return full;
    }
  );
}

/** Formats elapsed milliseconds as `HH:MM:SS` (e.g., `01:24:05`). */
export function formatDurationMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Deterministically maps a Discord display name to a readable dark-mode hex color. */
export function pickColorForAuthor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AUTHOR_PALETTE[hash % AUTHOR_PALETTE.length];
}

/** Buckets message timestamps into evenly spaced activity bins for the replay heatmap. */
export function computeActivityBins(
  messages: ReadonlyArray<{ offsetMs: number }>,
  durationMs: number,
  binCount = 60
): number[] {
  const bins = new Array<number>(binCount).fill(0);
  if (messages.length === 0) return bins;
  const safeDuration = Math.max(durationMs, 1000);
  for (const msg of messages) {
    const ratio = Math.min(0.9999, Math.max(0, msg.offsetMs / safeDuration));
    bins[Math.floor(ratio * binCount)] += 1;
  }
  return bins;
}
