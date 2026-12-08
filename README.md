# Nightmare Cinema

Cozy late-90s 16-bit SNES-styled weekly horror film club archive and Discord chat log viewer.

- **Public Calendar & Playbills:** Multi-year index of weekly double/triple features with 16-bit Bayer-dithered posters, search, and host filtering.
- **Full-Evening Chat Theater:** Reads Discrub HTML `.zip` Discord exports stored on Google Drive (avatars, custom emojis, GIFs, replies, spoilers, reactions), with Firestore text chunk fallback.
- **Evening Errata · Discord Reactions:** Summarizes the night's top emojis and most-reacted chat posts with one-click jumps into the chat feed.
- **Archivist Workspace:** Google-authenticated admin workflow for loading Drive `.zip` archives, looking up film metadata/posters, setting feature start cues, and publishing or editing billings.

---

## Quickstart

```bash
npm install
npm run dev      # Starts Express + Vite middleware on http://localhost:3000
npm run lint     # Type-checks client & server (tsc --noEmit)
npm run build    # Builds production SPA into dist/
npm start        # Runs production server (node server.ts) on PORT or 3000
```

### Optional Environment Variables (`.env`)
See `.env.example`:
- `TMDB_API_KEY` *(optional)* — TMDB v3 key or v4 Bearer token for deep VHS/horror lookups. Without it, `/api/movie-lookup` automatically falls back to iTunes Search, Wikipedia, and Letterboxd URLs.
- `PORT` *(optional)* — HTTP port (defaults to `3000`).

---

## Where to Find Everything (Codebase Map)

### Backend (`server.ts` & `server/`)
| File | Purpose |
| --- | --- |
| `server.ts` | Express HTTP entrypoint, API route handlers, dev Vite middleware, and production `dist/` static serving |
| `server/driveArchive.ts` | Downloads & extracts Google Drive Discrub HTML `.zip` exports into `archive_data/drive_cache/<fileId>/` (shares types with `src/types.ts`) |
| `server/movieLookup.ts` | Hybrid film search (`TMDB` -> `iTunes` + `Wikipedia` + `Letterboxd`) and HTTPS poster proxy allowlist (shares types with `src/types.ts`) |

### Frontend Entry, Styling & Localization (`index.html`, `src/`)
| File | Purpose |
| --- | --- |
| `index.html` | Page `<title>`, OpenGraph meta tags, Google Fonts (`IBM Plex Mono`, `Silkscreen`) |
| `src/index.css` | Tailwind v4 setup, color variables, `.snes-window` / `.snes-btn` bevels, `.crt-scanlines` |
| `src/App.tsx` | Centered brand header & sub-nav, footer, Firebase Auth listener, catalog fetch, and per-night chat log loader |
| `src/types.ts` | Shared TypeScript interfaces and mode unions (`ScreeningNight`, `FilmEntry`, `ReplayViewMode`, etc.) |
| `src/locales/en.ts` | **All visible UI copy** organized by section (`{placeholder}` templates) |
| `src/locales/index.ts` | Locale registry (`LOCALES`), `strings`, `formatCopy()`, `getHostDisplayLabel()`, `formatHostLabel()`, and `formatYearRuntime()` |

### Shared Frontend Libraries (`src/lib/`)
| File | Purpose |
| --- | --- |
| `src/lib/firebase.ts` | Firebase initialization, Google Auth + in-memory Drive OAuth token, Firestore CRUD & chunk fallback |
| `src/lib/googleDrive.ts` | Drive URL/ID extractors (`extractDriveFileId`, `extractDriveFolderId`) and folder `.zip` lister |
| `src/lib/formatters.ts` | Pure shared helpers (`decodeHtmlEntities`, `formatDurationMs`, `pickColorForAuthor`, `computeActivityBins`) used by both client and server |

### UI Components (`src/components/`)
| File | Purpose |
| --- | --- |
| `ScreeningCalendar.tsx` | Multi-year screening index, global search, `16 Bit Mode` checkbox, host/year/month dropdowns, sort/pagination, playbill cards, and Edit / confirmed Delete actions |
| `ReplayTheater.tsx` | Viewport-locked (`100dvh`) chat theater defaulting to `Playback` with `Full Log` mode, unified top control bar, collapsible search (`Top`/`Bottom`), and slim Theater Focus HUD |
| `ReplayPlaybackBar.tsx` | Unified timeline deck (`Play/Pause/Restart/-10s/+10s`, waveform scrubber, cue jumps, and slim Theater Focus HUD) sharing one movie clock across both modes |
| `PlaybillErrataDrawer.tsx` | Responsive overlay modal (side-by-side split on desktop, full-screen sheet on mobile) showing compact film cards and **Evening Errata · Discord Reactions** |
| `ChatMessageRow.tsx` | Renders a single Discord message (markdown, spoilers, custom emojis, replies, attachments, reactions) |
| `EmojiReactionBadge.tsx` | Shared Discord reaction badge (custom emoji image or Unicode fallback + count) used in chat rows and Evening Errata |
| `LogImporter.tsx` | Archivist-only form to publish new screening nights or edit existing playbills |
| `DriveArchivePicker.tsx` | Direct Drive `.zip` link loader + collapsible Drive Folder Browser |
| `CueFinderModal.tsx` | Searchable chat timestamp modal for setting a film's `Log Start Time` |
| `MovieLookupPanel.tsx` | Modal for querying `/api/movie-lookup` and applying poster/metadata to a film slot |
| `RetroPoster.tsx` | `<canvas>` 16-bit SNES Bayer-dithered poster renderer + VHS fallback card |
| `PosterModeToggle.tsx` | Shared `16 Bit Mode` checkbox toggling 16-bit SNES dithered vs. original posters in Calendar and Playbill modal |
| `ErrorBoundary.tsx` | Top-level React crash recovery UI |

### Firebase & Specification Docs
| File | Purpose |
| --- | --- |
| `firebase-applet-config.json` | Firebase project and Firestore database identifiers |
| `firebase-blueprint.json` | Canonical Firestore document schema and field limits |
| `firestore.rules` | Hardened Firestore security rules (public published reads, verified Archivist writes) |
| `SITE_SPEC.md` | Detailed save-point architecture & behavior specification |

---

## Common Developer Tasks

### Edit Visible Site Text or Add a Translation
1. Edit strings in `src/locales/en.ts` (keep `{tokens}` intact).
2. To add a translation, duplicate `src/locales/en.ts` (e.g., `src/locales/es.ts`) and register it in `src/locales/index.ts`.
3. Update `<title>` and `<meta>` tags in `index.html` separately for browser tab / social share previews.

### Update Discrub HTML `.zip` Parsing
1. Edit `parseSingleDiscrubHtmlPage` in `server/driveArchive.ts`.
2. Increment `CURRENT_PARSER_VERSION` in `server/driveArchive.ts` so existing `archive_data/drive_cache/` entries automatically rebuild on the next request.
