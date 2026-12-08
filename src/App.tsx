/**
 * Nightmare Cinema — Root Application Shell (`App.tsx`)
 *
 * Manages:
 *   - Top navigation bar & quiet footer (hidden when Theater Focus is active)
 *   - Firebase Auth state and Archivist role check (`rmcowen@gmail.com`)
 *   - Published nights catalog and per-night chat log loading
 *     (prefers full-media `/api/drive-archive/:fileId/messages.json`, falls back to Firestore chunks)
 */

import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogOut } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LogImporter } from './components/LogImporter';
import { ReplayTheater } from './components/ReplayTheater';
import { ScreeningCalendar } from './components/ScreeningCalendar';
import {
  auth,
  deleteScreeningNight,
  fetchNightChunks,
  fetchPublishedNights,
  publishScreeningNight,
  signInWithGoogle,
  signOutUser,
  testConnection,
  updateScreeningNight,
} from './lib/firebase';
import { formatCopy, strings } from './locales';
import type {
  EveningBookmark,
  FilmEntry,
  HostOption,
  NormalizedChatMessage,
  ParsedDiscordLog,
  PosterRenderMode,
  ReplayViewMode,
  ScreeningNight,
} from './types';

type ActiveTab = 'calendar' | 'replay' | 'import';

function NightmareCinemaContent() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('calendar');

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');

  const [cloudNights, setCloudNights] = useState<ScreeningNight[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [cloudChunkCache, setCloudChunkCache] = useState<Record<string, NormalizedChatMessage[]>>({});

  const [posterMode, setPosterMode] = useState<PosterRenderMode>('snes_16bit');
  const [crtScanlines, setCrtScanlines] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [replayViewMode, setReplayViewMode] = useState<ReplayViewMode>('playback');

  const [selectedNightId, setSelectedNightId] = useState<string>('');
  const [loadingNightId, setLoadingNightId] = useState<string | null>(null);
  const [logLoadErrorId, setLogLoadErrorId] = useState<string | null>(null);
  const [logRetryToken, setLogRetryToken] = useState(0);
  const [importerPrefillNight, setImporterPrefillNight] = useState<ScreeningNight | null>(null);

  const isAdmin = Boolean(user?.emailVerified && user.email === 'rmcowen@gmail.com');

  useEffect(() => {
    document.documentElement.lang = strings.meta.lang;
    void testConnection();
    const unsub = onAuthStateChanged(auth, (current) => {
      setUser(current);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    setCatalogLoading(true);
    const loadCloudCatalog = async () => {
      try {
        const nights = await fetchPublishedNights();
        if (!cancelled) {
          setCloudNights(nights);
        }
      } catch (err) {
        console.warn('Cloud catalog load notice:', err);
      } finally {
        if (!cancelled) {
          setCatalogLoading(false);
        }
      }
    };

    void loadCloudCatalog();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  useEffect(() => {
    if (activeTab === 'import' && authReady && !isAdmin) {
      setActiveTab('calendar');
    }
  }, [activeTab, authReady, isAdmin]);

  const allNights = useMemo(
    () => [...cloudNights].sort((a, b) => b.dateISO.localeCompare(a.dateISO)),
    [cloudNights]
  );

  const selectedNight = useMemo(
    () => allNights.find((n) => n.id === selectedNightId) ?? allNights[0] ?? null,
    [allNights, selectedNightId]
  );

  useEffect(() => {
    if (!selectedNight || !selectedNight.hasChatLog) {
      setLogLoadErrorId(null);
      return;
    }

    if (selectedNight.origin === 'cloud') {
      if (cloudChunkCache[selectedNight.id]) {
        setLogLoadErrorId(null);
        return;
      }

      let cancelled = false;
      setLoadingNightId(selectedNight.id);
      setLogLoadErrorId(null);

      const loadCloudNightLog = async (): Promise<NormalizedChatMessage[]> => {
        if (selectedNight.driveFileId) {
          try {
            const res = await fetch(
              `/api/drive-archive/${encodeURIComponent(selectedNight.driveFileId)}/messages.json`
            );
            if (res.ok) {
              const msgs = (await res.json()) as NormalizedChatMessage[];
              if (msgs.length > 0) return msgs;
            }
          } catch {
            // Fall back to Firestore text chunks if Drive cache is unreachable
          }
        }
        return fetchNightChunks(selectedNight.id);
      };

      loadCloudNightLog()
        .then((msgs) => {
          if (!cancelled) {
            setCloudChunkCache((prev) => ({ ...prev, [selectedNight.id]: msgs }));
          }
        })
        .catch((err) => {
          console.error('Failed loading night chat log:', err);
          if (!cancelled) {
            setLogLoadErrorId(selectedNight.id);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingNightId(null);
        });

      return () => {
        cancelled = true;
      };
    }
  }, [selectedNight, cloudChunkCache, logRetryToken]);

  const activeMessages = useMemo(() => {
    if (!selectedNight) return [];
    return cloudChunkCache[selectedNight.id] ?? [];
  }, [selectedNight, cloudChunkCache]);

  const handleOpenNightLog = useCallback((night: ScreeningNight) => {
    setSelectedNightId(night.id);
    setReplayViewMode('playback');
    setActiveTab('replay');
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (activeTab === 'replay' || activeTab === 'import') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [activeTab, selectedNightId]);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : strings.nav.signInFailed);
    }
  };

  const handleSignOut = async () => {
    setAuthError('');
    await signOutUser();
    if (activeTab === 'import') setActiveTab('calendar');
  };

  const handlePublishCloudNight = async (payload: {
    id: string;
    dateISO: string;
    nightTitle: string;
    host: HostOption;
    films: FilmEntry[];
    bookmarks: EveningBookmark[];
    driveFileId: string;
    parsed: ParsedDiscordLog;
  }) => {
    if (!user) throw new Error(strings.importer.errors.signInToPublish);
    const saved = await publishScreeningNight(
      {
        id: payload.id,
        dateISO: payload.dateISO,
        nightTitle: payload.nightTitle,
        host: payload.host,
        films: payload.films,
        bookmarks: payload.bookmarks,
        activityBins: payload.parsed.activityBins,
        durationMs: payload.parsed.durationMs,
        driveFileId: payload.driveFileId,
        messages: payload.parsed.messages,
      },
      user
    );
    setCloudChunkCache((prev) => ({ ...prev, [saved.id]: payload.parsed.messages }));
    setCloudNights((prev) => [saved, ...prev.filter((n) => n.id !== saved.id)]);
    setSelectedNightId(saved.id);
  };

  const handleUpdateCloudNight = async (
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
  ) => {
    if (!user) throw new Error(strings.importer.errors.signInToSave);
    const updated = await updateScreeningNight(
      existingNight,
      {
        dateISO: payload.dateISO,
        nightTitle: payload.nightTitle,
        host: payload.host,
        films: payload.films,
        bookmarks: payload.bookmarks,
        driveFileId: payload.driveFileId,
        parsed: payload.parsed
          ? {
              activityBins: payload.parsed.activityBins,
              durationMs: payload.parsed.durationMs,
              messages: payload.parsed.messages,
            }
          : undefined,
      },
      user
    );
    if (payload.parsed) {
      setCloudChunkCache((prev) => ({ ...prev, [updated.id]: payload.parsed!.messages }));
    }
    setCloudNights((prev) => [updated, ...prev.filter((n) => n.id !== updated.id)]);
    setSelectedNightId(updated.id);
    setImporterPrefillNight(updated);
  };

  const handleDeleteCloudNight = async (night: ScreeningNight) => {
    await deleteScreeningNight(night.id, night.chunkCount);
    const remaining = cloudNights.filter((n) => n.id !== night.id);
    setCloudNights(remaining);
    if (selectedNightId === night.id) {
      setSelectedNightId(remaining[0]?.id ?? '');
    }
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = useMemo(() => {
    const base: Array<{ id: ActiveTab; label: string }> = [
      { id: 'calendar', label: strings.nav.calendar },
    ];
    if (isAdmin) {
      base.push({ id: 'import', label: strings.nav.importLog });
    }
    return base;
  }, [isAdmin]);

  const isViewportLocked = activeTab === 'replay';

  return (
    <div
      className={`${
        isViewportLocked ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      } bg-[#111018] text-[#F3EFE6] relative flex flex-col`}
    >
      {crtScanlines && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 crt-scanlines opacity-25"
        />
      )}

      {/* Centered Brand Header + Centered Sub-Nav Row */}
      {!theaterMode && (
        <header className="shrink-0 border-b-2 border-[#2E2A45] bg-[#161422]">
          <div className="max-w-[1200px] mx-auto px-3 sm:px-6 py-2 sm:py-2.5 space-y-1.5">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div aria-hidden="true" />
              <a
                href="#calendar"
                onClick={(e) => {
                  e.preventDefault();
                  setImporterPrefillNight(null);
                  setReplayViewMode('playback');
                  setActiveTab('calendar');
                }}
                className="font-display text-base sm:text-xl text-[#F59E0B] tracking-tight whitespace-nowrap text-center justify-self-center"
              >
                {strings.brand.siteName}
              </a>

              <div className="flex items-center justify-end gap-2">
                {user && (
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    aria-label={strings.nav.signOut}
                    title={strings.nav.signOut}
                    className="snes-btn px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                    <span className="hidden sm:inline">{strings.nav.signOut}</span>
                  </button>
                )}
              </div>
            </div>

            <nav
              className="flex items-center justify-center gap-4 sm:gap-6 min-w-0"
              aria-label={strings.nav.primaryAriaLabel}
            >
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id !== 'import') setImporterPrefillNight(null);
                    if (item.id !== 'replay') setReplayViewMode('playback');
                    setActiveTab(item.id);
                  }}
                  className={`text-xs sm:text-sm font-medium pb-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    activeTab === item.id
                      ? 'text-[#F59E0B] border-[#F59E0B]'
                      : 'text-[#A39EC2] border-transparent hover:text-[#F3EFE6]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main
        className={`flex-1 max-w-[1200px] w-full mx-auto ${
          isViewportLocked
            ? 'min-h-0 px-3 sm:px-6 py-2.5 sm:py-3 flex flex-col gap-3'
            : 'px-4 sm:px-6 py-6 sm:py-8 space-y-6'
        }`}
      >
        {authError && (
          <div className="snes-window p-3 border-rose-500 text-xs text-rose-200 flex items-center justify-between gap-4">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError('')}
              className="text-[#F59E0B] underline cursor-pointer"
            >
              {strings.nav.dismissError}
            </button>
          </div>
        )}

        {activeTab === 'calendar' && (
          <ScreeningCalendar
            nights={allNights}
            isLoading={catalogLoading}
            posterMode={posterMode}
            onChangePosterMode={setPosterMode}
            onSelectNight={handleOpenNightLog}
            onAttachLogForNight={(night) => {
              setImporterPrefillNight(night);
              setActiveTab('import');
            }}
            onEditNight={(night) => {
              setImporterPrefillNight(night);
              setActiveTab('import');
            }}
            onOpenImporter={() => {
              setImporterPrefillNight(null);
              setActiveTab('import');
            }}
            onDeleteCloudNight={(night) => void handleDeleteCloudNight(night)}
            isAdmin={isAdmin}
          />
        )}

        {activeTab === 'replay' && (
          <ReplayTheater
            night={selectedNight}
            messages={activeMessages}
            isLoadingMessages={loadingNightId === selectedNight?.id}
            logLoadError={logLoadErrorId === selectedNight?.id}
            onRetryLoadLog={() => {
              setLogLoadErrorId(null);
              setLogRetryToken((t) => t + 1);
            }}
            posterMode={posterMode}
            onChangePosterMode={setPosterMode}
            theaterMode={theaterMode}
            viewMode={replayViewMode}
            onChangeViewMode={setReplayViewMode}
            isAdmin={isAdmin}
            onToggleTheaterMode={() => setTheaterMode((t) => !t)}
            onOpenCalendar={() => {
              setTheaterMode(false);
              setReplayViewMode('playback');
              setActiveTab('calendar');
            }}
            onOpenImporter={() => {
              setTheaterMode(false);
              setReplayViewMode('playback');
              if (isAdmin) {
                setActiveTab('import');
              } else {
                setActiveTab('calendar');
              }
            }}
          />
        )}

        {activeTab === 'import' && isAdmin && (
          <LogImporter
            key={importerPrefillNight?.id ?? 'new'}
            posterMode={posterMode}
            prefillNight={importerPrefillNight}
            isSignedIn={Boolean(user)}
            isAdmin={isAdmin}
            onSignIn={handleSignIn}
            onPublishCloudNight={handlePublishCloudNight}
            onUpdateCloudNight={handleUpdateCloudNight}
            onCancelEdit={() => {
              setImporterPrefillNight(null);
              setActiveTab('calendar');
            }}
            onPublishedNavigateCalendar={() => {
              setImporterPrefillNight(null);
              setActiveTab('calendar');
            }}
          />
        )}
      </main>

      {/* Quiet Footer */}
      {!theaterMode && !isViewportLocked && (
        <footer className="border-t-2 border-[#2E2A45] bg-[#161422] py-5">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#A39EC2]">
            <div className="flex items-center gap-3">
              <span className="font-display text-[#F59E0B]">{strings.brand.siteName}</span>
              <span aria-hidden="true">·</span>
              <span>{strings.brand.footerTagline}</span>
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setCrtScanlines((s) => !s)}
                className="hover:text-[#F3EFE6] underline cursor-pointer"
              >
                {crtScanlines ? strings.nav.disableScanlines : strings.nav.enableScanlines}
              </button>
              {user ? (
                <span className="font-mono text-[#DDD6FE]">
                  {isAdmin
                    ? formatCopy(strings.nav.archivistBadge, {
                        name: user.displayName || user.email || '',
                      })
                    : formatCopy(strings.nav.viewerBadge, { email: user.email || '' })}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="hover:text-[#F3EFE6] underline cursor-pointer"
                >
                  {strings.nav.archivistSignIn}
                </button>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NightmareCinemaContent />
    </ErrorBoundary>
  );
}
