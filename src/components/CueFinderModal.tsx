/**
 * Feature Start Cue Finder Modal (`CueFinderModal`)
 *
 * Lets the Archivist search messages inside a loaded chat log and click any
 * entry to populate a film's `Log Start Time` (`HH:MM:SS`) bookmark.
 */

import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatDurationMs } from '../lib/formatters';
import { formatCopy, strings } from '../locales';
import type { NormalizedChatMessage } from '../types';

interface CueFinderModalProps {
  filmNumber: number;
  filmTitle: string;
  messages: NormalizedChatMessage[];
  onPickOffset: (offsetMs: number) => void;
  onClose: () => void;
}

export function CueFinderModal({
  filmNumber,
  filmTitle,
  messages,
  onPickOffset,
  onClose,
}: CueFinderModalProps) {
  const [cueSearch, setCueSearch] = useState('time');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const cueMatches = useMemo(() => {
    const q = cueSearch.trim().toLowerCase();
    const list = q
      ? messages.filter(
          (m) => m.content.toLowerCase().includes(q) || m.authorName.toLowerCase().includes(q)
        )
      : messages;
    return list.slice(0, 40);
  }, [messages, cueSearch]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={strings.importer.cueModalAria}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="snes-window max-w-xl w-full max-h-[88dvh] flex flex-col p-4 sm:p-5 space-y-3 sm:space-y-4 overflow-hidden">
        <div className="shrink-0 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm text-[#F59E0B]">{strings.importer.cueModalTitle}</h2>
            <p className="text-xs text-[#A39EC2]">
              {strings.importer.cueModalSubtitlePrefix}{' '}
              <span className="text-[#F3EFE6]">
                {filmTitle.trim() ||
                  formatCopy(strings.importer.featureLabel, { number: filmNumber })}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="snes-btn p-1.5 shrink-0"
            aria-label={strings.importer.cueModalCloseAria}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative shrink-0">
          <Search
            className="w-3.5 h-3.5 text-[#A39EC2] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={cueSearch}
            onChange={(e) => setCueSearch(e.target.value)}
            placeholder={strings.importer.cueSearchPlaceholder}
            className="w-full snes-inset pl-8 pr-3 py-2 text-xs text-[#F3EFE6]"
            autoFocus
          />
        </div>

        <div className="flex-1 min-h-0 max-h-80 overflow-y-auto space-y-2 pr-1">
          {cueMatches.length === 0 ? (
            <div className="snes-inset p-4 text-center text-xs text-[#A39EC2]">
              {strings.importer.cueNoMatches}
            </div>
          ) : (
            cueMatches.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onPickOffset(m.offsetMs)}
                className="w-full text-left snes-inset p-3 hover:border-[#F59E0B] transition-colors space-y-1 cursor-pointer"
              >
                <div className="flex items-center justify-between font-mono text-[11px] text-[#A39EC2]">
                  <span style={{ color: m.authorColor }}>{m.authorName}</span>
                  <span className="tabular-nums text-[#F59E0B]">
                    {formatDurationMs(m.offsetMs)}
                  </span>
                </div>
                <p className="text-xs text-[#F3EFE6] line-clamp-2">
                  {m.content || strings.importer.cueMediaFallback}
                </p>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
