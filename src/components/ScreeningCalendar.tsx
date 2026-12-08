/**
 * Nightmare Screening Calendar (`ScreeningCalendar`)
 *
 * Public multi-year index of published weekly movie billings.
 * Defaults to the newest archived year/month and supports full-text search
 * (movie title, director, night title, YYYY-MM), Host / Year / Month dropdowns,
 * a `16 Bit Mode` poster toggle checkbox, chronological sorting & 24-card pagination,
 * and Archivist-only Edit/Delete actions.
 */

import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquareText,
  Pencil,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationMs } from '../lib/formatters';
import {
  formatCopy,
  formatHostLabel,
  formatYearRuntime,
  getHostDisplayLabel,
  strings,
} from '../locales';
import {
  HOST_OPTIONS,
  type HostOption,
  type PosterRenderMode,
  type ScreeningNight,
} from '../types';
import { PosterModeToggle } from './PosterModeToggle';
import { RetroPoster } from './RetroPoster';

interface ScreeningCalendarProps {
  nights: ScreeningNight[];
  isLoading?: boolean;
  posterMode: PosterRenderMode;
  onChangePosterMode: (mode: PosterRenderMode) => void;
  onSelectNight: (night: ScreeningNight) => void;
  onAttachLogForNight: (night: ScreeningNight) => void;
  onEditNight?: (night: ScreeningNight) => void;
  onOpenImporter?: () => void;
  onDeleteCloudNight: (night: ScreeningNight) => void;
  isAdmin: boolean;
}

const PAGE_SIZE = 24;

function getCalendarFilmsGridClass(count: number): string {
  if (count <= 1) return 'grid grid-cols-1 max-w-[260px]';
  if (count === 3 || count >= 5) return 'grid grid-cols-2 sm:grid-cols-3 gap-4';
  return 'grid grid-cols-2 gap-4';
}

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[#F59E0B] text-[#111018] px-0.5 font-semibold">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function ScreeningCalendar({
  nights,
  isLoading = false,
  posterMode,
  onChangePosterMode,
  onSelectNight,
  onAttachLogForNight,
  onEditNight,
  onOpenImporter,
  onDeleteCloudNight,
  isAdmin,
}: ScreeningCalendarProps) {
  const availableYears = useMemo(() => {
    const years = Array.from(new Set(nights.map((n) => n.year))).sort((a, b) => b - a);
    return years.length > 0 ? years : [new Date().getFullYear()];
  }, [nights]);

  const newestNight = useMemo(() => {
    if (nights.length === 0) return null;
    return [...nights].sort((a, b) => b.dateISO.localeCompare(a.dateISO))[0];
  }, [nights]);

  const [hasManualDateFilter, setHasManualDateFilter] = useState(false);
  const [selectedYear, setSelectedYear] = useState<number | 'all'>(
    newestNight?.year ?? availableYears[0]
  );
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>(
    newestNight?.month ?? 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [hostFilter, setHostFilter] = useState<HostOption | 'all'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const resultsHeaderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasManualDateFilter && newestNight) {
      setSelectedYear(newestNight.year);
      setSelectedMonth(newestNight.month);
    }
  }, [hasManualDateFilter, newestNight]);

  const filteredNights = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = nights.filter((n) => {
      if (q) {
        if (!n.filmTitlesSearch.includes(q) && !n.dateISO.includes(q)) return false;
      } else {
        if (selectedYear !== 'all' && n.year !== selectedYear) return false;
        if (selectedYear !== 'all' && selectedMonth !== 'all' && n.month !== selectedMonth) {
          return false;
        }
      }
      if (hostFilter !== 'all' && n.host !== hostFilter) return false;
      return true;
    });
    return sortOrder === 'asc'
      ? [...list].sort((a, b) => a.dateISO.localeCompare(b.dateISO))
      : [...list].sort((a, b) => b.dateISO.localeCompare(a.dateISO));
  }, [nights, searchQuery, selectedYear, selectedMonth, hostFilter, sortOrder]);

  const isMonthlyPlaybillView =
    !searchQuery.trim() && selectedYear !== 'all' && selectedMonth !== 'all';

  const totalPages = Math.max(1, Math.ceil(filteredNights.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleNights = isMonthlyPlaybillView
    ? filteredNights
    : filteredNights.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const changePage = (nextPage: number, scrollToResults = false) => {
    const clamped = Math.min(totalPages, Math.max(1, nextPage));
    setPage(clamped);
    if (scrollToResults) {
      resultsHeaderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const renderPagination = (scrollToResults = false) => {
    if (isMonthlyPlaybillView || totalPages <= 1) return null;
    return (
      <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => changePage(safePage - 1, scrollToResults)}
          className="snes-btn px-2.5 py-1.5"
          aria-label={strings.calendar.previousPageAria}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {totalPages > 2 ? (
          <select
            value={safePage}
            onChange={(e) => changePage(Number.parseInt(e.target.value, 10), scrollToResults)}
            aria-label={strings.calendar.pageJumpAriaLabel}
            className="snes-inset px-2.5 py-1.5 text-xs text-[#F3EFE6] font-mono tabular-nums cursor-pointer"
          >
            {Array.from({ length: totalPages }, (_, idx) => {
              const p = idx + 1;
              return (
                <option key={p} value={p}>
                  {formatCopy(strings.calendar.pageIndicator, { page: p, total: totalPages })}
                </option>
              );
            })}
          </select>
        ) : (
          <span className="text-[#A39EC2]">
            {formatCopy(strings.calendar.pageIndicator, {
              page: safePage,
              total: totalPages,
            })}
          </span>
        )}

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => changePage(safePage + 1, scrollToResults)}
          className="snes-btn px-2.5 py-1.5"
          aria-label={strings.calendar.nextPageAria}
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Multi-Year Search & Marquee Controls */}
      <div className="snes-window p-3.5 sm:p-5 space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-3">
            <h1 className="font-display text-lg sm:text-2xl text-[#F59E0B] leading-tight">
              {strings.calendar.heading}
            </h1>

            <PosterModeToggle mode={posterMode} onChange={onChangePosterMode} />
          </div>

          <p className="text-sm text-[#A39EC2] tabular-nums">
            {availableYears.length > 1
              ? formatCopy(strings.calendar.summaryAcrossYears, {
                  count: nights.length,
                  nightWord:
                    nights.length === 1
                      ? strings.calendar.nightSingular
                      : strings.calendar.nightPlural,
                  yearCount: availableYears.length,
                  startYear: availableYears[availableYears.length - 1],
                  endYear: availableYears[0],
                })
              : formatCopy(strings.calendar.summarySingleYear, {
                  count: nights.length,
                  nightWord:
                    nights.length === 1
                      ? strings.calendar.nightSingular
                      : strings.calendar.nightPlural,
                  year: availableYears[0],
                })}
          </p>
        </div>

        {/* Search Input + Host Filter */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-9 relative">
            <Search
              className="w-4 h-4 text-[#A39EC2] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={strings.calendar.searchPlaceholder}
              className="w-full snes-inset pl-9 pr-3 py-2 text-sm text-[#F3EFE6] placeholder:text-[#7E789E]"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={hostFilter}
              onChange={(e) => {
                setHostFilter(e.target.value as HostOption | 'all');
                setPage(1);
              }}
              aria-label={strings.calendar.hostFilterAriaLabel}
              className="w-full snes-inset px-3 py-2 text-sm text-[#F3EFE6]"
            >
              <option value="all">{strings.calendar.allHostsOption}</option>
              {HOST_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {getHostDisplayLabel(opt)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Year & Month Dropdown Selectors (or Active Search Summary) */}
        {!searchQuery.trim() ? (
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-center">
            <div className="sm:col-span-3">
              <select
                value={selectedYear === 'all' ? 'all' : String(selectedYear)}
                onChange={(e) => {
                  const val = e.target.value;
                  setHasManualDateFilter(true);
                  if (val === 'all') {
                    setSelectedYear('all');
                    setSelectedMonth('all');
                  } else {
                    setSelectedYear(Number.parseInt(val, 10));
                  }
                  setPage(1);
                }}
                aria-label={strings.calendar.yearFilterAriaLabel}
                className="w-full snes-inset px-3 py-2 text-sm font-mono tabular-nums text-[#F3EFE6]"
              >
                <option value="all">{strings.calendar.allYearsButton}</option>
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <select
                value={selectedYear === 'all' || selectedMonth === 'all' ? 'all' : String(selectedMonth)}
                disabled={selectedYear === 'all'}
                onChange={(e) => {
                  const val = e.target.value;
                  setHasManualDateFilter(true);
                  setSelectedMonth(val === 'all' ? 'all' : Number.parseInt(val, 10));
                  setPage(1);
                }}
                aria-label={strings.calendar.monthFilterAriaLabel}
                className="w-full snes-inset px-3 py-2 text-sm text-[#F3EFE6] disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <option value="all">{strings.calendar.allYearMonthsButton}</option>
                {strings.calendar.monthsFull.map((label, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#F59E0B] font-mono pt-1">
            <span>
              {formatCopy(strings.calendar.searchingBanner, {
                total: nights.length,
                query: searchQuery.trim(),
                matches: filteredNights.length,
              })}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setPage(1);
              }}
              className="underline hover:text-[#FDE68A] cursor-pointer"
            >
              {strings.calendar.clearSearch}
            </button>
          </div>
        )}
      </div>

      {/* Results Header */}
      <div
        ref={resultsHeaderRef}
        className="flex flex-wrap items-center justify-between gap-3 scroll-mt-4"
      >
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
          <h2 className="font-display text-base text-[#F3EFE6]">
            {searchQuery.trim()
              ? formatCopy(strings.calendar.resultsSearchTitle, { count: filteredNights.length })
              : isMonthlyPlaybillView
              ? formatCopy(strings.calendar.resultsMonthlyTitle, {
                  month: strings.calendar.monthsFull[(selectedMonth as number) - 1] ?? '',
                  year: selectedYear,
                })
              : selectedYear === 'all'
              ? formatCopy(strings.calendar.resultsAllYearsTitle, { count: filteredNights.length })
              : formatCopy(strings.calendar.resultsYearTitle, {
                  year: selectedYear,
                  count: filteredNights.length,
                })}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filteredNights.length > 1 && (
            <select
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value as 'desc' | 'asc');
                setPage(1);
              }}
              aria-label={strings.calendar.sortOrderAriaLabel}
              className="snes-inset px-2.5 py-1.5 text-xs text-[#F3EFE6] font-mono cursor-pointer"
            >
              <option value="desc">{strings.calendar.sortNewestFirst}</option>
              <option value="asc">{strings.calendar.sortOldestFirst}</option>
            </select>
          )}
          {renderPagination(false)}
        </div>
      </div>

      {/* Empty / Loading States or Screening Grid */}
      {isLoading && nights.length === 0 ? (
        <div className="snes-window p-8 text-center space-y-2">
          <p className="font-display text-base text-[#F59E0B]">{strings.calendar.loadingTitle}</p>
          <p className="text-sm text-[#A39EC2]">{strings.calendar.loadingSubtitle}</p>
        </div>
      ) : nights.length === 0 ? (
        <div className="snes-window p-8 text-center space-y-4">
          <div className="space-y-1.5">
            <p className="font-display text-base text-[#F59E0B]">
              {strings.calendar.emptyArchiveTitle}
            </p>
            <p className="text-sm text-[#A39EC2]">
              {isAdmin
                ? strings.calendar.emptyArchiveAdminSubtitle
                : strings.calendar.emptyArchiveVisitorSubtitle}
            </p>
          </div>
          {isAdmin && onOpenImporter && (
            <button
              type="button"
              onClick={onOpenImporter}
              className="snes-btn snes-btn-primary px-4 py-2 text-xs whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{strings.calendar.importFirstButton}</span>
            </button>
          )}
        </div>
      ) : visibleNights.length === 0 ? (
        <div className="snes-window p-8 text-center space-y-3">
          <p className="font-display text-base text-[#F59E0B]">
            {strings.calendar.noMatchesTitle}
          </p>
          <p className="text-sm text-[#A39EC2]">{strings.calendar.noMatchesSubtitle}</p>
          <button
            type="button"
            onClick={() => {
              setHasManualDateFilter(true);
              setSearchQuery('');
              setHostFilter('all');
              setSelectedYear('all');
              setSelectedMonth('all');
              setPage(1);
            }}
            className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap"
          >
            {strings.calendar.resetFiltersButton}
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {visibleNights.map((night) => {
              const canManage = night.origin === 'cloud' && isAdmin;
              const hostLabel = formatHostLabel(night.host, strings.calendar.hostPrefix);
              const metaHeader = (
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-[#A39EC2] border-b border-[#2E2A45] pb-2">
                  <span className="text-[#F59E0B] font-semibold">{night.dateISO}</span>
                  <span>
                    {hostLabel ? `${hostLabel} · ` : ''}
                    {night.films.length}{' '}
                    {night.films.length === 1
                      ? strings.calendar.filmSingular
                      : strings.calendar.filmPlural}{' '}
                    ·{' '}
                    {formatCopy(strings.calendar.msgsCount, {
                      count: night.totalMessages.toLocaleString(),
                    })}
                  </span>
                </div>
              );

              return (
                <article
                  key={night.id}
                  className="snes-window p-3.5 sm:p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    {night.hasChatLog ? (
                      <button
                        type="button"
                        onClick={() => onSelectNight(night)}
                        className="w-full text-left group cursor-pointer space-y-3"
                        title={strings.calendar.openLogTooltip}
                      >
                        {metaHeader}
                        <h3 className="font-mono font-semibold text-base text-[#F3EFE6] group-hover:text-[#F59E0B] group-hover:underline leading-snug transition-colors">
                          {highlightMatch(night.nightTitle, searchQuery)}
                        </h3>
                      </button>
                    ) : (
                      <div className="space-y-3">
                        {metaHeader}
                        <h3 className="font-mono font-semibold text-base text-[#F3EFE6] leading-snug">
                          {highlightMatch(night.nightTitle, searchQuery)}
                        </h3>
                      </div>
                    )}

                    {/* Featured Films Grid */}
                    <div className={getCalendarFilmsGridClass(night.films.length)}>
                      {night.films.map((film, idx) => {
                        const yearRuntime = formatYearRuntime(
                          film.year,
                          film.runtimeMinutes,
                          strings.calendar.runtimeMinutes
                        );
                        return (
                          <div key={`${film.title}_${idx}`} className="flex flex-col gap-2 min-w-0">
                            <div className="space-y-0.5">
                              <div className="text-[11px] font-mono text-[#F59E0B]">
                                {formatCopy(strings.calendar.featureLabel, { number: idx + 1 })}
                              </div>
                              <h4 className="text-sm font-semibold text-[#F3EFE6] leading-snug line-clamp-2 min-h-[2.5rem]">
                                {highlightMatch(film.title, searchQuery)}
                              </h4>
                            </div>

                            <RetroPoster
                              src={film.posterUrl}
                              title={film.title}
                              year={film.year}
                              mode={posterMode}
                              className="w-full aspect-[2/3] border border-[#3C3659]"
                            />

                            <div className="space-y-1 text-xs min-w-0">
                              {yearRuntime && (
                                <div className="font-mono text-[#A39EC2] tabular-nums">
                                  {yearRuntime}
                                </div>
                              )}
                              {film.director && (
                                <div className="text-[#A39EC2] truncate">
                                  {strings.calendar.directorPrefix}{' '}
                                  {highlightMatch(film.director, searchQuery)}
                                </div>
                              )}
                              {film.tagline && (
                                <p className="text-[#DDD6FE]/80 italic line-clamp-2 leading-snug">
                                  &ldquo;{film.tagline}&rdquo;
                                </p>
                              )}
                              {film.letterboxdUrl && (
                                <a
                                  href={film.letterboxdUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[#F59E0B] hover:underline pt-0.5"
                                >
                                  <span>{strings.calendar.letterboxdLink}</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="text-[11px] font-mono text-[#A39EC2] tabular-nums">
                      {night.hasChatLog ? (
                        <span>
                          {formatCopy(strings.calendar.chatLogSpan, {
                            duration: formatDurationMs(night.durationMs),
                          })}
                        </span>
                      ) : (
                        <span>{strings.calendar.indexEntryNoLog}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onEditNight ? onEditNight(night) : onAttachLogForNight(night)
                            }
                            className="snes-btn px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0"
                            title={strings.calendar.editButtonTooltip}
                            aria-label={formatCopy(strings.calendar.editButtonAria, {
                              title: night.nightTitle,
                            })}
                          >
                            <Pencil className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                            <span>{strings.calendar.editButton}</span>
                          </button>
                          {pendingDeleteId === night.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingDeleteId(null);
                                  onDeleteCloudNight(night);
                                }}
                                className="snes-btn snes-btn-horror px-2.5 py-1.5 text-xs whitespace-nowrap"
                              >
                                {strings.calendar.confirmDeleteButton}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(null)}
                                className="snes-btn px-2 py-1.5 text-xs whitespace-nowrap"
                              >
                                {strings.calendar.cancelDeleteButton}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(night.id)}
                              className="snes-btn px-2.5 py-1.5 text-xs text-rose-300"
                              title={strings.calendar.deleteButtonTooltip}
                              aria-label={formatCopy(strings.calendar.deleteButtonAria, {
                                title: night.nightTitle,
                              })}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}

                      {night.hasChatLog ? (
                        <button
                          type="button"
                          onClick={() => onSelectNight(night)}
                          className="snes-btn snes-btn-primary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                        >
                          <MessageSquareText className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{strings.calendar.viewChatLogButton}</span>
                        </button>
                      ) : isAdmin ? (
                        <button
                          type="button"
                          onClick={() => onAttachLogForNight(night)}
                          className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{strings.calendar.attachLogButton}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-mono text-[#7E789E]">
                          {strings.calendar.archivePending}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {!isMonthlyPlaybillView && totalPages > 1 && (
            <div className="flex justify-end pt-1">{renderPagination(true)}</div>
          )}
        </div>
      )}
    </div>
  );
}
