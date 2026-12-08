/**
 * Film Metadata & Poster Search Modal (`MovieLookupPanel`)
 *
 * Queries `GET /api/movie-lookup` (TMDB when configured, with keyless iTunes,
 * Wikipedia, and Letterboxd URL fallbacks) so the Archivist can populate a
 * film slot's title, year, director, runtime, tagline, overview, and poster URL.
 */

import { Loader2, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCopy, strings } from '../locales';
import type { FilmEntry, MovieLookupCandidate, PosterRenderMode } from '../types';
import { RetroPoster } from './RetroPoster';

interface MovieLookupPanelProps {
  initialQuery?: string;
  posterMode: PosterRenderMode;
  onSelect: (film: FilmEntry) => void;
  onClose: () => void;
}

export function MovieLookupPanel({
  initialQuery = '',
  posterMode,
  onSelect,
  onClose,
}: MovieLookupPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [year, setYear] = useState('');
  const [letterboxdUrl, setLetterboxdUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<MovieLookupCandidate[]>([]);
  const [tmdbConfigured, setTmdbConfigured] = useState<boolean | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() && !letterboxdUrl.trim()) {
      setError(strings.lookup.enterTitleOrUrlError);
      return;
    }

    setLoading(true);
    setError('');
    setHasSearched(true);

    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (year.trim()) params.set('year', year.trim());
      if (letterboxdUrl.trim()) params.set('letterboxdUrl', letterboxdUrl.trim());

      const res = await fetch(`/api/movie-lookup?${params.toString()}`);
      const data = (await res.json()) as {
        tmdbConfigured?: boolean;
        results?: MovieLookupCandidate[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || strings.lookup.lookupFailedError);
      }
      setTmdbConfigured(Boolean(data.tmdbConfigured));
      setResults(data.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : strings.lookup.proxyUnreachableError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#09080E]/85 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={strings.lookup.heading}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="snes-window max-w-2xl w-full max-h-[88dvh] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3.5 sm:p-4 border-b-2 border-[#2E2A45] flex items-center justify-between gap-4 bg-[#171524]">
          <div>
            <h3 className="font-display text-sm sm:text-base text-[#F59E0B]">
              {strings.lookup.heading}
            </h3>
            <p className="text-xs text-[#A39EC2]">{strings.lookup.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="snes-btn p-2 text-xs"
            aria-label={strings.lookup.closeAria}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={runSearch} className="shrink-0 p-3.5 sm:p-4 border-b border-[#2E2A45] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={strings.lookup.titlePlaceholder}
              className="sm:col-span-7 snes-inset px-3 py-2 text-sm text-[#F3EFE6] placeholder:text-[#7E789E]"
            />
            <input
              type="number"
              min={1920}
              max={2030}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder={strings.lookup.yearPlaceholder}
              className="sm:col-span-2 snes-inset px-3 py-2 text-sm font-mono tabular-nums text-[#F3EFE6] placeholder:text-[#7E789E]"
            />
            <button
              type="submit"
              disabled={loading}
              className="sm:col-span-3 snes-btn snes-btn-primary px-3 py-2 text-xs whitespace-nowrap"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{strings.lookup.searchingButton}</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" />
                  <span>{strings.lookup.lookupButton}</span>
                </>
              )}
            </button>
          </div>

          <input
            type="url"
            value={letterboxdUrl}
            onChange={(e) => setLetterboxdUrl(e.target.value)}
            placeholder={strings.lookup.letterboxdPlaceholder}
            className="w-full snes-inset px-3 py-2 text-xs text-[#F3EFE6] placeholder:text-[#7E789E]"
          />

          {tmdbConfigured !== null && (
            <div className="text-[11px] font-mono text-[#A39EC2]">
              {strings.lookup.activeModePrefix}{' '}
              {tmdbConfigured ? strings.lookup.activeModeTmdb : strings.lookup.activeModeKeyless}
            </div>
          )}

          {error && (
            <div className="snes-inset p-2.5 text-xs text-rose-300 border-rose-500/40">{error}</div>
          )}
        </form>

        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3 flex-1 min-h-0 bg-[#12101B]">
          {loading ? (
            <div className="py-10 text-center text-xs font-mono text-[#A39EC2]">
              {strings.lookup.queryingDatabases}
            </div>
          ) : hasSearched && results.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="font-display text-sm text-[#F59E0B]">{strings.lookup.noMatchesTitle}</p>
              <p className="text-xs text-[#A39EC2]">{strings.lookup.noMatchesSubtitle}</p>
            </div>
          ) : (
            results.map((item) => (
              <div
                key={item.id}
                className="snes-window p-3 flex flex-col sm:flex-row gap-3 items-start"
              >
                <RetroPoster
                  src={item.posterUrl}
                  title={item.title}
                  year={item.year}
                  mode={posterMode}
                  className="w-16 h-24 shrink-0 border border-[#3C3659]"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[#F3EFE6]">
                      {item.title} {item.year ? `(${item.year})` : ''}
                    </h4>
                    <span className="text-[11px] font-mono text-[#F59E0B] uppercase">
                      {item.source}
                    </span>
                  </div>
                  <div className="text-xs text-[#A39EC2] flex flex-wrap items-center gap-2">
                    {item.director && (
                      <span>
                        {formatCopy(strings.lookup.directorPrefix, { director: item.director })}
                      </span>
                    )}
                    {item.director && item.runtimeMinutes && <span aria-hidden="true">·</span>}
                    {item.runtimeMinutes && (
                      <span className="font-mono tabular-nums">
                        {formatCopy(strings.lookup.runtimeMinutes, {
                          minutes: item.runtimeMinutes,
                        })}
                      </span>
                    )}
                  </div>
                  {item.overview && (
                    <p className="text-xs text-[#DDD6FE]/80 line-clamp-2 leading-relaxed">
                      {item.overview}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelect({
                      title: item.title,
                      year: item.year,
                      director: item.director,
                      runtimeMinutes: item.runtimeMinutes,
                      tagline: item.tagline,
                      overview: item.overview,
                      posterUrl: item.posterUrl,
                      letterboxdUrl: item.letterboxdUrl,
                      source: item.source,
                    });
                    onClose();
                  }}
                  className="snes-btn snes-btn-primary px-3 py-1.5 text-xs whitespace-nowrap shrink-0 self-end sm:self-center"
                >
                  {strings.lookup.useFilmButton}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
