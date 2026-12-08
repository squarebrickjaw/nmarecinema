# Nightmare Cinema — Application Specification (Save Point)

**Save Point Date:** 2026-12-04  
**Primary Archivist Email:** `rmcowen@gmail.com`  
**Firebase Project / Firestore Database:** `concise-subset-3drm3` / `ai-studio-5f30b7b1-18a7-47b1-a71f-0fbc59e4542c`  

---

## 1. Purpose & Concept

**Nightmare Cinema** is a lightweight, cozy late-90s 16-bit SNES-styled archive and chat log viewer for a weekly horror movie club. It combines:
- A **multi-year screening calendar & index** of weekly film billings (double/triple features, posters, directors, runtimes, taglines, and Letterboxd links).
- A **full-evening Discord chat log theater** backed by Discrub HTML `.zip` exports stored on Google Drive (with text fallback chunks stored in Firestore).
- An **Archivist-only workspace** for importing, editing, and publishing weekly billings directly from Google Drive `.zip` archives.

---

## 2. Tech Stack & Runtime Architecture

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` icons.
- **Backend Server (`server.ts`):** Express 4 HTTP server (port `3000` in dev/prod) serving:
  - Vite middlewares in development (`npm run dev` via `tsx server.ts`)
  - Static production bundle (`dist/`) in production (`npm run build` + `npm start` via `node server.ts`)
  - Backend proxy & archive extraction endpoints (`/api/*`)
- **Database & Auth:** Firebase Authentication (Google Sign-In + optional read-only Google Drive OAuth token kept strictly in memory) and Cloud Firestore.
- **Heavy Media Storage:** Discrub HTML `.zip` exports remain on Google Drive (`driveFileId`) and are unpacked on demand into local server cache (`archive_data/drive_cache/<fileId>/`).

---

## 3. Visual Design System & Typography

Defined in `index.html` and `src/index.css`:

- **Color Palette:**
  - Deep midnight canvas `#111018`, header/footer `#161422`, panel `#1C1A29`, elevated `#262338`, inset `#141220`
  - SNES bevel borders `#4B456E` (highlight) / `#09080E` (shadow)
  - Marquee Amber `#F59E0B`, Horror Crimson `#E11D48`, Cream text `#F3EFE6`, Muted text `#A39EC2`
- **Typography:**
  - **Default UI & Chat Body Font (`--font-mono`):** `IBM Plex Mono` (set on `body` and chat feed for crisp punctuation and fixed-width legibility)
  - **Marquee / Major Section Headings (`--font-display`):** `Silkscreen` (used on brand mark, page headings, and empty/status headers)
- **SNES Controls & Atmosphere:**
  - `.snes-window`, `.snes-inset`, `.snes-btn`, `.snes-btn-primary`, `.snes-btn-horror`
  - Optional global `.crt-scanlines` overlay toggled from the footer (`Enable/Disable CRT Scanlines`)
- **Retro Poster Dithering (`src/components/RetroPoster.tsx`):**
  - **16-Bit SNES (`snes_16bit`):** Client-side `<canvas>` downscale (`112x168`) with 4x4 Bayer ordered dithering across a 24-color palette + scanlines.
  - **Original (`original`):** Unmodified poster display; the shared `PosterModeToggle.tsx` (`16 Bit Mode` checkbox) switches modes across both the calendar and the Playbill modal.
  - External poster URLs load through `/api/poster-proxy` so `<canvas>` pixel manipulation avoids CORS tainting.

---

## 4. Core Views & Features

### 4.1 App Shell (`src/App.tsx`)
- **Centered Header & Sub-Nav** (hidden in `Theater Focus` mode):
  - Top row: Centered `Nightmare Cinema` brand link returning to Calendar, with `Sign Out` button pinned right when signed in.
  - Sub-nav row immediately beneath the brand: Centered navigation (`Calendar`, plus `Import Log` when signed in as Archivist).
- **Viewport & Scroll Behavior:** Automatically scrolls browser window to `(0, 0)` when entering `replay` or `import`. On the `replay` tab, locks the outer shell to `h-[100dvh]` and hides the footer so the chat feed stays completely inside the viewport with zero outer page scrolling.
- **Quiet Footer:** Brand tagline (`Nightmare Cinema Weekly Billing & Chat Archive`), CRT Scanlines toggle, and `Archivist Sign In` / active user badge (shown on Calendar and Importer views).

### 4.2 Nightmare Screening Calendar (`src/components/ScreeningCalendar.tsx`)
- **Auto-Focus & State:** Loads published `nights` sorted newest-first from Firestore and automatically selects the newest night's year and month on load.
- **Search & Filters:**
  - `16 Bit Mode` checkbox pinned in the upper-right corner of the calendar control box (toggles `16-Bit SNES` dithered vs. `Original` posters).
  - Global text search across film titles, directors, night titles, hosts, and `YYYY-MM` dates (with matched text highlighting), paired beside the `Host` dropdown (`Jeff`, `Matt`, `Evan`, `KT`, `Ron`, `Guest Spot`, `April Fools`, `Blank`).
  - Compact `Year` (`All Years` + available years) and `Month` (`All Year` + full month names, disabled when `All Years` is active) dropdown selectors, plus a one-click `Reset Filters` button when no screenings match.
  - Chronological `Newest First` / `Oldest First` sort selector and 24-card pagination (`Prev` / page-jump `<select>` / `Next`) at both the top and bottom of multi-month / search results.
- **Screening Cards:**
  - Clickable blog-style card header (date, host, film count, message count, night title) and `View Chat Log` primary button both open the log view.
  - Displays side-by-side posters (1–6 films), feature numbers, runtime, director, tagline, and external Letterboxd links.
  - Archivist-only `Edit` (opens pre-filled edit mode) and inline two-step `Delete` confirmation (`Delete` / `Cancel`) to prevent accidental deletion.

### 4.3 Chat Log Replay Theater (`ReplayTheater.tsx`, `ReplayPlaybackBar.tsx`, `PlaybillErrataDrawer.tsx`, `ChatMessageRow.tsx`)
- **Log Loading & Recovery:** Attempts `/api/drive-archive/:fileId/messages.json` first (full media/emoji fidelity), automatically falls back to Firestore `nights/{id}/chunks`, and shows a `Retry Load` error state if both sources fail.
- **Unified Viewport-Locked Theater & Tabbed Modes (`100dvh`):**
  - Both modes share the same compact top control row (`[Playback | Full Log]` left, icon-only `Search` & `Theater Focus` right) above the full-width evening title/metadata, collapsible in-chat search (`Top`/`Bottom` vertical scroll buttons), keyboard-accessible `ReplayPlaybackBar` (`Play/Pause`, `Restart`, `-10s`/`+10s`, waveform scrubber, bookmark jumps), and modal `PlaybillErrataDrawer` handling so switching tabs keeps the ongoing movie clock (`playbackMs`) running with zero layout shift:
  - **`Playback` (Default):** Companion watch-along streamer pre-loaded with all messages up to the earliest feature bookmark (`bookmarks[0].offsetMs`, or `00:00:00` if none). Scrolling up with the vertical scrollbar browses earlier messages without moving the scrub bar and surfaces a floating `Jump to Current` button.
  - **`Full Log`:** Displays the full evening chat immediately while staying driven by the **exact same** `playbackMs` clock, Play/Pause transport, and waveform scrubber—vertical scrolling (`Top`/`Bottom` or scrollbar) browses history or future freely without moving the scrub bar, and `Jump to Current` returns straight to the active movie timestamp.
- **Posters & Errata Modal (`PlaybillErrataDrawer.tsx`):** Available in both `Playback` and `Full Log` (hidden in `Theater Focus`); `Show Posters & Errata (N)` opens an integrated overlay (edge-to-edge `100dvh` sheet on mobile/narrow windows; centered `max-h-[86dvh]` side-by-side modal on desktop `lg:`+) with `PosterModeToggle` (`16 Bit Mode`), notes visibility toggle, `Close` pinned top-right, compact horizontal film thumbnail cards (`64–80px` + metadata + Letterboxd link), and **Evening Errata · Discord Reactions** (top emojis + clickable ranked most-reacted posts that jump straight to the chat feed).
- **Theater Focus:** Centers the chat feed at `max-w-3xl` (full-width on mobile) and strips all non-essential UI—hiding the top app nav, `Back to Calendar` bar, evening title, mode tabs, search bar, and bookmark cue strip—leaving only a unified slim watch-along HUD (`Play/Pause` icon, status badge + time signature, universal icon-only `Exit Focus` button/`Escape` key, and the heatmap scrub bar) above the chat feed.
- **Rich Discord Rendering (`ChatMessageRow.tsx` & `EmojiReactionBadge.tsx`):**
  - Memoized rows preserving line breaks (`whitespace-pre-wrap`), single-pass HTML entity decoding (`decodeHtmlEntities` in `src/lib/formatters.ts`), spoilers (`||...||`), bold/italic/strikethrough/inline code, sentence-punctuation-safe clickable links, custom Discord emojis, avatars, reply bars, `[BOT]` tags, shared reaction badges (`EmojiReactionBadge.tsx`), and media attachments (images, looping GIF/MP4 videos).

### 4.4 Archivist Importer & Editor (`LogImporter.tsx`, `DriveArchivePicker.tsx`, `CueFinderModal.tsx`, `MovieLookupPanel.tsx`)
- **Unified Form (`Evening Playbill Details` / `Edit Evening Playbill`):**
  - Metadata: Screening Date (`YYYY-MM-DD`), Host, Evening Title.
  - **Linked Discrub HTML `.zip` Archive (`DriveArchivePicker.tsx`):** Paste any Google Drive file URL/ID (`Load Drive .zip`) or open the collapsible **Browse Drive Folder** panel (connects read-only Google Drive OAuth to list `.zip` files in a shared folder).
  - **Edit Mode Preservation:** Allows updating date, host, title, films, and start markers via `updateScreeningNight` (`updateDoc`) without requiring `.zip` re-upload unless changing the Drive file link, with collision-safe exact bookmark title matching.
- **Features on the Bill (1–6 films):**
  - `Lookup Poster & Errata` modal searches TMDB (when `TMDB_API_KEY` is configured), falling back to iTunes Search, Wikipedia, and optional Letterboxd URLs (`server/movieLookup.ts`), with `Escape` and backdrop dismissal.
  - Inline `Log Start Time` (`HH:MM:SS`) per film + optional on-demand `CueFinderModal` (`Find cue in log`) to pick a chat timestamp directly from the parsed log.

---

## 5. Server Endpoints & Drive Archive Cache (`server.ts`, `server/driveArchive.ts`, `server/movieLookup.ts`)

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Health check and `{ tmdbConfigured }` flag |
| `GET /api/movie-lookup` | Hybrid metadata search (`server/movieLookup.ts`: TMDB -> iTunes + Wikipedia + Letterboxd URL parser) |
| `GET /api/poster-proxy` | HTTPS image proxy restricted to `.tmdb.org`, `.mzstatic.com`, `.ltrbxd.com`, `.wikimedia.org` (5 MB max) |
| `POST /api/drive-archive/parse` | Downloads & extracts Drive `.zip` into `archive_data/drive_cache/<fileId>/`, returns `meta` + `messages` |
| `GET /api/drive-archive/:fileId/messages.json` | Serves cached normalized chat JSON (re-extracting on demand if cache missing/stale) |
| `GET /api/drive-archive/:fileId/media/*` | Serves extracted `.zip` avatars, custom emojis, stickers, images, and videos |

- **Parser Version:** `CURRENT_PARSER_VERSION = 2` (includes single-pass HTML entity decoding across message text, embeds, author names, reply bars, and channel titles; automatically invalidates stale disk caches).
- **Archive Limits:** 250 MB max `.zip` file size; Drive links must be shared as **"Anyone with the link can view"** (or loaded using an authenticated Archivist Drive OAuth token).

---

## 6. Firestore Schema & Security (`firebase-blueprint.json`, `firestore.rules`, `security_spec.md`)

- **`/nights/{nightId}` (`ScreeningNight`):** Calendar metadata, `films` (1–6), `bookmarks` (0–12), `activityBins` (up to 60), `totalMessages`, `durationMs`, `chunkCount`, `driveFileId`, `hostUid`, `isPublished`, server `createdAt`/`updatedAt`.
- **`/nights/{nightId}/chunks/{chunkId}` (`ChatChunk`):** 200-message chunks (max 250 per rule) with `blob:` URLs stripped so Firestore always holds a portable text fallback.
- **`/schedule/{scheduleId}` (`ScheduleItem`) & `/admins/{uid}` (`AdminUser`):** Supported in schema and rules for upcoming schedule/admin expansion.
- **Security Invariants:**
  - Public visitors can only read (`get`/`list`) documents where `isPublished == true`.
  - Only verified Archivist (`rmcowen@gmail.com` with `email_verified == true` or UIDs in `/admins/{uid}`) can create/update/delete.
  - `update` rules enforce `hostUid` and `createdAt` immutability, server `updatedAt == request.time`, and strict `affectedKeys().hasOnly(...)` allowlists.

---

## 7. Centralized Copy & Localization (`src/locales/`)

- **`src/locales/en.ts`:** Contains all visible UI text strings grouped by area (`meta`, `brand`, `nav`, `posterModes`, `hostLabels`, `calendar`, `replay`, `importer`, `lookup`, `errorBoundary`), using `{placeholder}` tokens for dynamic values.
- **`src/locales/index.ts`:** Exports `SiteStrings` (`DeepString<typeof en>`), `LOCALES` registry, `strings`, `formatCopy()`, `getHostDisplayLabel()`, `formatHostLabel()`, and `formatYearRuntime()`.
- **Adding Translations:** Copy `src/locales/en.ts` (e.g. to `src/locales/es.ts`), translate values while keeping `{...}` tokens intact, and register it in `src/locales/index.ts`. Browser `<title>` and social meta tags live in `index.html`.

---

## 8. Environment Variables, Build & Hosting Notes

- **Environment Variables (`.env.example`):**
  - `TMDB_API_KEY` *(optional)* — TMDB v3 API key or v4 Bearer token for deep genre/VHS metadata lookups.
  - `GEMINI_API_KEY` *(optional/runtime-injected in AI Studio)*
  - `APP_URL` *(optional deployment URL)*
- **Local / Production Commands:**
  - Install: `npm install`
  - Type-check: `npm run lint` (`tsc --noEmit`)
  - Production build: `npm run build` (`vite build` -> `dist/`)
  - Production start: `npm start` (`node server.ts`, listens on `PORT` or `3000`)
- **Hosting Requirements:** Requires a Node.js runtime (`server.ts`) rather than static-only hosting so `/api/*` archive unpacking and media/poster proxies run. On ephemeral-disk free Node hosts, sleeping containers wipe `archive_data/drive_cache/` and re-fetch `.zip` archives on demand from Google Drive.
