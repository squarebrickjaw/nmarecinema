/**
 * Shared `16 Bit Mode` Poster Checkbox (`PosterModeToggle`)
 *
 * Used identically in both the Screening Calendar header and the Replay Theater's
 * Posters & Errata modal so toggling 16-bit Bayer dithering feels consistent everywhere.
 */

import { strings } from '../locales';
import type { PosterRenderMode } from '../types';

interface PosterModeToggleProps {
  mode: PosterRenderMode;
  onChange: (mode: PosterRenderMode) => void;
  compact?: boolean;
}

export function PosterModeToggle({ mode, onChange, compact = false }: PosterModeToggleProps) {
  return (
    <label
      className={`inline-flex items-center gap-2 snes-inset ${
        compact ? 'px-2 py-1' : 'px-2.5 py-1.5'
      } text-xs text-[#F3EFE6] cursor-pointer whitespace-nowrap shrink-0 select-none hover:border-[#F59E0B]`}
    >
      <input
        type="checkbox"
        checked={mode === 'snes_16bit'}
        onChange={(e) => onChange(e.target.checked ? 'snes_16bit' : 'original')}
        className="w-3.5 h-3.5 accent-[#F59E0B] cursor-pointer"
      />
      <span>{strings.posterModes.mode16BitCheckbox}</span>
    </label>
  );
}
