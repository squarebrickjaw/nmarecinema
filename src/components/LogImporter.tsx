/**
 * Archivist Screening Importer & Playbill Editor (`LogImporter`)
 *
 * Protected view (Archivist-only) used to create or update a weekly billing:
 *   1. Evening metadata: date (`YYYY-MM-DD`), host, and playbill title
 *   2. Linked Discrub HTML `.zip` archive via `DriveArchivePicker`
 *   3. Features on the bill (`1–6` films) with `MovieLookupPanel` and optional `CueFinderModal`
 */

import { CheckCircle2, Clock, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDurationMs } from '../lib/formatters';
import { getDriveAccessToken } from '../lib/firebase';
import { extractDriveFileId } from '../lib/googleDrive';
import { formatCopy, getHostDisplayLabel, strings } from '../locales';
import {
  HOST_OPTIONS,
  type EveningBookmark,
  type FilmEntry,
  type HostOption,
  type NormalizedChatMessage,
  type ParsedDiscordLog,
  type PosterRenderMode,
  type ScreeningNight,
} from '../types';
import { CueFinderModal } from './CueFinderModal';
import { DriveArchivePicker } from './DriveArchivePicker';
import { MovieLookupPanel } from './MovieLookupPanel';
import { RetroPoster } from './RetroPoster';

interface LogImporterProps {
  posterMode: PosterRenderMode;
  prefillNight?: ScreeningNight | null;
  isSignedIn: boolean;
  isAdmin: boolean;
  onSignIn: () => Promise<void>;
  onPublishCloudNight: (payload: {
    id: string;
    dateISO: string;
    nightTitle: string;
    host: HostOption;
    films: FilmEntry[];
    bookmarks: EveningBookmark[];
    driveFileId: string;
    parsed: ParsedDiscordLog;
  }) => Promise<void>;
  onUpdateCloudNight: (
    existingNight: ScreeningNight,
    payload: {
      dateISO: string;
      nightTitle: string;
      host: HostOption;
      films: FilmEntry[];
      bookmarks: EveningBookmark[];
      driveFileId?: string;
      parsed?: ParsedDiscordLog;
    }
  ) => Promise<void>;
  onCancelEdit?: () => void;
  onPublishedNavigateCalendar: () => void;
}

function emptyFilm(): FilmEntry {
  return {
    title: '',
    year: null,
    director: '',
    runtimeMinutes: null,
    tagline: '',
    overview: '',
    posterUrl: '',
    letterboxdUrl: '',
    source: 'manual',
  };
}

function parseDurationInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d{1,3}(:\d{1,2}){0,2}$/.test(trimmed)) return null;
  const parts = trimmed.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) return null;
    return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
  }
  if (parts.length === 2) {
    if (parts[1] >= 60) return null;
    return (parts[0] * 60 + parts[1]) * 1000;
  }
  return parts[0] * 1000;
}

function buildInitialStartTimes(prefillNight?: ScreeningNight | null): {
  offsets: Record<number, number>;
  drafts: Record<number, string>;
} {
  const offsets: Record<number, number> = {};
  const drafts: Record<number, string> = {};
  if (prefillNight?.bookmarks?.length && prefillNight?.films?.length) {
    const usedBookmarks = new Set<number>();
    prefillNight.films.forEach((film, idx) => {
      const titleLower = film.title.trim().toLowerCase();
      if (!titleLower) return;

      let matchIdx = prefillNight.bookmarks.findIndex((bm, bmIdx) => {
        if (usedBookmarks.has(bmIdx)) return false;
        const label = bm.label.trim().toLowerCase();
        return label === `${titleLower} start` || label === titleLower;
      });
      if (matchIdx === -1) {
        matchIdx = prefillNight.bookmarks.findIndex(
          (bm, bmIdx) => !usedBookmarks.has(bmIdx) && bm.label.toLowerCase().includes(titleLower)
        );
      }
      if (matchIdx !== -1) {
        usedBookmarks.add(matchIdx);
        const match = prefillNight.bookmarks[matchIdx];
        offsets[idx] = match.offsetMs;
        drafts[idx] = formatDurationMs(match.offsetMs);
      }
    });
  }
  return { offsets, drafts };
}

export function LogImporter({
  posterMode,
  prefillNight,
  isSignedIn,
  isAdmin,
  onSignIn,
  onPublishCloudNight,
  onUpdateCloudNight,
  onCancelEdit,
  onPublishedNavigateCalendar,
}: LogImporterProps) {
  const isEditing = Boolean(prefillNight && prefillNight.origin === 'cloud');
  const initialStartTimes = useMemo(() => buildInitialStartTimes(prefillNight), [prefillNight]);

  const [driveFileInput, setDriveFileInput] = useState(
    prefillNight?.driveFileId
      ? `https://drive.google.com/file/d/${prefillNight.driveFileId}/view`
      : ''
  );
  const [activeDriveFileId, setActiveDriveFileId] = useState(prefillNight?.driveFileId ?? '');
  const [sourceLabel, setSourceLabel] = useState('');
  const [parsed, setParsed] = useState<ParsedDiscordLog | null>(null);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [parseError, setParseError] = useState('');

  const [dateISO, setDateISO] = useState(
    prefillNight?.dateISO ?? new Date().toISOString().slice(0, 10)
  );
  const [nightTitle, setNightTitle] = useState(
    prefillNight?.nightTitle ?? strings.importer.defaultNightTitle
  );
  const [host, setHost] = useState<HostOption>(prefillNight?.host ?? 'Blank');
  const [films, setFilms] = useState<FilmEntry[]>(
    prefillNight?.films.length ? prefillNight.films : [emptyFilm(), emptyFilm()]
  );

  const [filmStartOffsetsMs, setFilmStartOffsetsMs] = useState<Record<number, number>>(
    initialStartTimes.offsets
  );
  const [filmStartDrafts, setFilmStartDrafts] = useState<Record<number, string>>(
    initialStartTimes.drafts
  );
  const [cueModalFilmIdx, setCueModalFilmIdx] = useState<number | null>(null);
  const [lookupIndex, setLookupIndex] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishStatus, setPublishStatus] = useState('');

  const loadDriveZipById = async (
    fileId: string,
    labelHint?: string
  ): Promise<ParsedDiscordLog | null> => {
    setLoadingArchive(true);
    setParseError('');
    setPublishStatus('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = getDriveAccessToken();
      if (token) headers['X-Drive-Access-Token'] = token;

      const res = await fetch('/api/drive-archive/parse', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fileId }),
      });

      const payload = (await res.json()) as {
        error?: string;
        meta?: {
          fileId: string;
          channelName: string;
          totalMessages: number;
          durationMs: number;
          firstTimestampMs: number;
          lastTimestampMs: number;
          activityBins: number[];
          extractedAssetCount: number;
        };
        messages?: NormalizedChatMessage[];
      };

      if (!res.ok || !payload.meta || !payload.messages) {
        throw new Error(payload.error || strings.importer.errors.loadZipFailed);
      }

      const logResult: ParsedDiscordLog = {
        format: 'discrub_zip_html',
        channelName: payload.meta.channelName,
        guildName: 'Google Drive Discrub Archive',
        messages: payload.messages,
        durationMs: payload.meta.durationMs,
        activityBins: payload.meta.activityBins,
        firstTimestampMs: payload.meta.firstTimestampMs,
        lastTimestampMs: payload.meta.lastTimestampMs,
        bundledAssetCount: payload.meta.extractedAssetCount,
      };

      setParsed(logResult);
      setActiveDriveFileId(payload.meta.fileId);
      setSourceLabel(labelHint || `${payload.meta.channelName}.zip`);

      if (!prefillNight) {
        const d = new Date(payload.meta.firstTimestampMs);
        if (!Number.isNaN(d.getTime())) setDateISO(d.toISOString().slice(0, 10));
      }
      return logResult;
    } catch (err) {
      setParsed(null);
      setActiveDriveFileId(prefillNight?.driveFileId ?? '');
      setParseError(err instanceof Error ? err.message : strings.importer.errors.unpackZipFailed);
      return null;
    } finally {
      setLoadingArchive(false);
    }
  };

  const handleLoadFromDirectLink = async () => {
    const fileId = extractDriveFileId(driveFileInput);
    if (!fileId) {
      setParseError(strings.importer.errors.invalidDriveFileLink);
      return;
    }
    await loadDriveZipById(fileId);
  };

  const combinedBookmarks = useMemo(() => {
    const list: EveningBookmark[] = [];
    films.forEach((film, idx) => {
      const offsetMs = filmStartOffsetsMs[idx];
      if (typeof offsetMs === 'number' && Number.isFinite(offsetMs) && offsetMs >= 0) {
        const labelBase =
          film.title.trim() || formatCopy(strings.importer.featureLabel, { number: idx + 1 });
        list.push({
          label: formatCopy(strings.importer.bookmarkStartLabel, { title: labelBase }),
          offsetMs,
        });
      }
    });
    return list.sort((a, b) => a.offsetMs - b.offsetMs);
  }, [films, filmStartOffsetsMs]);

  const canSaveExistingWithoutReload = Boolean(
    isEditing && prefillNight && (prefillNight.hasChatLog || prefillNight.driveFileId)
  );

  const handleOpenCueModal = async (filmIdx: number) => {
    if (parsed) {
      setCueModalFilmIdx(filmIdx);
      return;
    }
    const targetId = extractDriveFileId(driveFileInput) || activeDriveFileId;
    if (!targetId) return;
    const loaded = await loadDriveZipById(targetId);
    if (loaded) setCueModalFilmIdx(filmIdx);
  };

  const handlePublishCloud = async () => {
    if (!isAdmin) {
      setParseError(strings.importer.errors.adminOnlyPublish);
      return;
    }
    const cleanFilms = films.filter((f) => f.title.trim().length > 0);
    if (cleanFilms.length === 0) {
      setParseError(strings.importer.errors.enterFilmTitle);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) {
      setParseError(strings.importer.errors.invalidDateFormat);
      return;
    }

    const enteredDriveId = extractDriveFileId(driveFileInput);

    if (isEditing && prefillNight) {
      if (!parsed && enteredDriveId && enteredDriveId !== (prefillNight.driveFileId ?? '')) {
        setParseError(strings.importer.errors.reloadUpdatedDriveLink);
        return;
      }
      if (!parsed && !canSaveExistingWithoutReload) {
        setParseError(strings.importer.errors.loadArchiveFirst);
        return;
      }

      setPublishing(true);
      setParseError('');
      setPublishStatus('');
      try {
        await onUpdateCloudNight(prefillNight, {
          dateISO,
          nightTitle: nightTitle.trim() || cleanFilms.map((f) => f.title).join(' + '),
          host,
          films: cleanFilms,
          bookmarks: combinedBookmarks,
          driveFileId: activeDriveFileId || prefillNight.driveFileId,
          parsed: parsed ?? undefined,
        });
        setPublishStatus(strings.importer.savedStatus);
      } catch (err) {
        setParseError(
          err instanceof Error ? err.message : strings.importer.errors.saveChangesFailed
        );
      } finally {
        setPublishing(false);
      }
      return;
    }

    if (!parsed || !activeDriveFileId) {
      setParseError(strings.importer.errors.loadArchiveFirst);
      return;
    }

    setPublishing(true);
    setParseError('');
    setPublishStatus('');
    try {
      await onPublishCloudNight({
        id: `night_${dateISO}_${Date.now()}`,
        dateISO,
        nightTitle: nightTitle.trim() || cleanFilms.map((f) => f.title).join(' + '),
        host,
        films: cleanFilms,
        bookmarks: combinedBookmarks,
        driveFileId: activeDriveFileId,
        parsed,
      });
      setPublishStatus(strings.importer.publishedStatus);
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : strings.importer.errors.publishNightFailed
      );
    } finally {
      setPublishing(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="snes-window p-8 text-center space-y-4">
        <h1 className="font-display text-lg text-[#F59E0B]">
          {strings.importer.archivistOnlyTitle}
        </h1>
        <p className="text-sm text-[#A39EC2] max-w-md mx-auto">
          {strings.importer.archivistOnlySubtitle}
        </p>
        {!isSignedIn && (
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="snes-btn snes-btn-primary px-4 py-2 text-xs whitespace-nowrap"
          >
            {strings.importer.archivistSignInButton}
          </button>
        )}
      </div>
    );
  }

  const filledFilmsCount = films.filter((f) => f.title.trim().length > 0).length;

  return (
    <div className="max-w-[960px] mx-auto">
      <div className="snes-window p-3.5 sm:p-6 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-xl text-[#F59E0B]">
              {isEditing
                ? strings.importer.editPlaybillTitle
                : strings.importer.newPlaybillTitle}
            </h1>
            <p className="text-sm text-[#A39EC2]">
              {isEditing
                ? strings.importer.editPlaybillSubtitle
                : strings.importer.newPlaybillSubtitle}
            </p>
          </div>
          {isEditing && onCancelEdit && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
            >
              {strings.importer.backToCalendarButton}
            </button>
          )}
        </div>

        {/* 1. Screening Date / Host / Evening Title */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs text-[#A39EC2]" htmlFor="importer-date-input">
              {strings.importer.screeningDateLabel}
            </label>
            <input
              id="importer-date-input"
              type="date"
              value={dateISO}
              onChange={(e) => setDateISO(e.target.value)}
              className="w-full snes-inset px-3 py-2 text-sm font-mono text-[#F3EFE6]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-[#A39EC2]" htmlFor="importer-host-select">
              {strings.importer.hostLabel}
            </label>
            <select
              id="importer-host-select"
              value={host}
              onChange={(e) => setHost(e.target.value as HostOption)}
              className="w-full snes-inset px-3 py-2 text-sm text-[#F3EFE6]"
            >
              {HOST_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {getHostDisplayLabel(opt)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-[#A39EC2]" htmlFor="importer-title-input">
              {strings.importer.eveningTitleLabel}
            </label>
            <input
              id="importer-title-input"
              type="text"
              value={nightTitle}
              onChange={(e) => setNightTitle(e.target.value)}
              placeholder={strings.importer.eveningTitlePlaceholder}
              className="w-full snes-inset px-3 py-2 text-sm text-[#F3EFE6]"
            />
          </div>
        </div>

        {/* 2. Linked Discrub HTML .zip Archive */}
        <DriveArchivePicker
          isSignedIn={isSignedIn}
          isEditing={isEditing}
          prefillNight={prefillNight}
          driveFileInput={driveFileInput}
          onChangeDriveFileInput={setDriveFileInput}
          activeDriveFileId={activeDriveFileId}
          sourceLabel={sourceLabel}
          parsed={parsed}
          loadingArchive={loadingArchive}
          parseError={parseError}
          onLoadDirectLink={() => void handleLoadFromDirectLink()}
          onSelectDriveFile={(fileId, fileName) => {
            setDriveFileInput(`https://drive.google.com/file/d/${fileId}/view`);
            void loadDriveZipById(fileId, fileName);
          }}
        />

        {/* 3. Features on the Bill */}
        <div className="pt-5 border-t border-[#2E2A45] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#F3EFE6]">
              {formatCopy(strings.importer.featuresHeading, { count: films.length })}
            </h2>
            {films.length < 6 && (
              <button
                type="button"
                onClick={() => setFilms((prev) => [...prev, emptyFilm()])}
                className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{strings.importer.addFilmButton}</span>
              </button>
            )}
          </div>

          <div className="space-y-4">
            {films.map((film, idx) => {
              const startOffsetMs = filmStartOffsetsMs[idx];
              const draftVal =
                filmStartDrafts[idx] ??
                (typeof startOffsetMs === 'number' ? formatDurationMs(startOffsetMs) : '');

              return (
                <div key={idx} className="snes-inset p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[#F59E0B]">
                      {formatCopy(strings.importer.featureLabel, { number: idx + 1 })}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLookupIndex(idx)}
                        className="snes-btn snes-btn-primary px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        <Search className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{strings.importer.lookupPosterButton}</span>
                      </button>
                      {films.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilms((prev) => prev.filter((_, i) => i !== idx));
                            setFilmStartOffsetsMs((prev) => {
                              const next: Record<number, number> = {};
                              Object.entries(prev).forEach(([k, v]) => {
                                const num = Number(k);
                                if (num < idx) next[num] = v;
                                if (num > idx) next[num - 1] = v;
                              });
                              return next;
                            });
                            setFilmStartDrafts((prev) => {
                              const next: Record<number, string> = {};
                              Object.entries(prev).forEach(([k, v]) => {
                                const num = Number(k);
                                if (num < idx) next[num] = v;
                                if (num > idx) next[num - 1] = v;
                              });
                              return next;
                            });
                          }}
                          className="snes-btn p-1.5 text-xs text-rose-300"
                          aria-label={formatCopy(strings.importer.removeFeatureAria, {
                            number: idx + 1,
                          })}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-4 items-start">
                    <RetroPoster
                      src={film.posterUrl}
                      title={
                        film.title ||
                        formatCopy(strings.importer.featureLabel, { number: idx + 1 })
                      }
                      year={film.year}
                      mode={posterMode}
                      className="w-20 h-28 shrink-0 border border-[#3C3659]"
                    />

                    <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        value={film.title}
                        onChange={(e) =>
                          setFilms((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, title: e.target.value } : item
                            )
                          )
                        }
                        placeholder={strings.importer.filmTitlePlaceholder}
                        className="sm:col-span-8 snes-window px-3 py-1.5 text-xs text-[#F3EFE6]"
                      />
                      <input
                        type="number"
                        value={film.year ?? ''}
                        onChange={(e) =>
                          setFilms((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    year: e.target.value
                                      ? Number.parseInt(e.target.value, 10)
                                      : null,
                                  }
                                : item
                            )
                          )
                        }
                        placeholder={strings.importer.filmYearPlaceholder}
                        className="sm:col-span-4 snes-window px-3 py-1.5 text-xs font-mono text-[#F3EFE6]"
                      />
                      <input
                        type="text"
                        value={film.director}
                        onChange={(e) =>
                          setFilms((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, director: e.target.value } : item
                            )
                          )
                        }
                        placeholder={strings.importer.filmDirectorPlaceholder}
                        className="sm:col-span-6 snes-window px-3 py-1.5 text-xs text-[#F3EFE6]"
                      />
                      <input
                        type="url"
                        value={film.posterUrl}
                        onChange={(e) =>
                          setFilms((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, posterUrl: e.target.value } : item
                            )
                          )
                        }
                        placeholder={strings.importer.filmPosterUrlPlaceholder}
                        className="sm:col-span-6 snes-window px-3 py-1.5 text-xs text-[#F3EFE6]"
                      />

                      <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex items-center gap-2 text-xs">
                          <Clock className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                          <label htmlFor={`film-start-${idx}`} className="text-[#A39EC2]">
                            {strings.importer.logStartTimeLabel}
                          </label>
                          <input
                            id={`film-start-${idx}`}
                            type="text"
                            value={draftVal}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFilmStartDrafts((prev) => ({ ...prev, [idx]: val }));
                              if (!val.trim()) {
                                setFilmStartOffsetsMs((prev) => {
                                  const next = { ...prev };
                                  delete next[idx];
                                  return next;
                                });
                                return;
                              }
                              const ms = parseDurationInput(val);
                              if (ms !== null) {
                                setFilmStartOffsetsMs((prev) => ({ ...prev, [idx]: ms }));
                              }
                            }}
                            onBlur={() => {
                              const currentMs = filmStartOffsetsMs[idx];
                              if (typeof currentMs === 'number') {
                                setFilmStartDrafts((prev) => ({
                                  ...prev,
                                  [idx]: formatDurationMs(currentMs),
                                }));
                              } else {
                                setFilmStartDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[idx];
                                  return next;
                                });
                              }
                            }}
                            placeholder={strings.importer.logStartTimePlaceholder}
                            className="w-28 snes-window px-2.5 py-1 text-xs font-mono tabular-nums text-[#F59E0B]"
                          />
                        </div>

                        {(parsed || activeDriveFileId) && (
                          <button
                            type="button"
                            disabled={loadingArchive}
                            onClick={() => void handleOpenCueModal(idx)}
                            className="text-xs text-[#A39EC2] hover:text-[#F59E0B] underline cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            {loadingArchive && !parsed
                              ? strings.importer.loadingLogLink
                              : strings.importer.findCueLink}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Publish Status + Action Bar */}
        {publishStatus && (
          <div className="snes-inset p-3.5 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{publishStatus}</span>
            </div>
            <button
              type="button"
              onClick={onPublishedNavigateCalendar}
              className="text-[#F59E0B] underline cursor-pointer font-medium whitespace-nowrap"
            >
              {strings.importer.viewOnCalendarLink}
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-[#2E2A45] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#A39EC2] font-mono tabular-nums">
            <span>
              {filledFilmsCount}{' '}
              {filledFilmsCount === 1
                ? strings.importer.featureSingular
                : strings.importer.featurePlural}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {formatCopy(strings.importer.startMarkerSummary, {
                count: combinedBookmarks.length,
                markerWord:
                  combinedBookmarks.length === 1
                    ? strings.importer.startMarkerSingular
                    : strings.importer.startMarkerPlural,
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {parsed
                ? strings.importer.statusZipReady
                : canSaveExistingWithoutReload
                ? strings.importer.statusExistingArchiveLinked
                : strings.importer.statusLoadZipToPublish}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isEditing && onCancelEdit && (
              <button
                type="button"
                disabled={publishing}
                onClick={onCancelEdit}
                className="snes-btn px-4 py-2.5 text-xs whitespace-nowrap shrink-0"
              >
                {strings.importer.cancelButton}
              </button>
            )}
            <button
              type="button"
              disabled={(!parsed && !canSaveExistingWithoutReload) || publishing}
              onClick={() => void handlePublishCloud()}
              className="snes-btn snes-btn-primary px-4 sm:px-5 py-2.5 text-xs text-center sm:whitespace-nowrap max-w-full"
            >
              {publishing
                ? isEditing
                  ? strings.importer.savingChanges
                  : strings.importer.publishingToArchive
                : isEditing
                ? strings.importer.saveChangesButton
                : strings.importer.publishToArchiveButton}
            </button>
          </div>
        </div>
      </div>

      {cueModalFilmIdx !== null && parsed && (
        <CueFinderModal
          filmNumber={cueModalFilmIdx + 1}
          filmTitle={films[cueModalFilmIdx]?.title ?? ''}
          messages={parsed.messages}
          onPickOffset={(offsetMs) => {
            const targetIdx = cueModalFilmIdx;
            setFilmStartOffsetsMs((prev) => ({ ...prev, [targetIdx]: offsetMs }));
            setFilmStartDrafts((prev) => ({
              ...prev,
              [targetIdx]: formatDurationMs(offsetMs),
            }));
            setCueModalFilmIdx(null);
          }}
          onClose={() => setCueModalFilmIdx(null)}
        />
      )}

      {lookupIndex !== null && (
        <MovieLookupPanel
          initialQuery={films[lookupIndex]?.title ?? ''}
          posterMode={posterMode}
          onClose={() => setLookupIndex(null)}
          onSelect={(found) => {
            setFilms((prev) => prev.map((f, idx) => (idx === lookupIndex ? found : f)));
          }}
        />
      )}
    </div>
  );
}
