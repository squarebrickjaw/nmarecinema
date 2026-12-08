/**
 * Hybrid Film Metadata & Poster Proxy Helpers
 *
 * Powers `GET /api/movie-lookup` and `GET /api/poster-proxy` in `server.ts`.
 * Priority order for movie search:
 *   1. Direct Letterboxd film URL scraping (if provided)
 *   2. TMDB API v3/v4 (when `TMDB_API_KEY` is configured)
 *   3. Keyless fallbacks: iTunes Search + English Wikipedia
 */

import { decodeHtmlEntities } from '../src/lib/formatters.ts';
import type { MovieLookupCandidate } from '../src/types.ts';

const ALLOWED_POSTER_HOST_SUFFIXES = [
  '.tmdb.org',
  '.mzstatic.com',
  '.ltrbxd.com',
  '.wikimedia.org',
];

const ALLOWED_POSTER_EXACT_HOSTS = new Set([
  'image.tmdb.org',
  'a.ltrbxd.com',
  's.ltrbxd.com',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
]);

/** Validates external poster URLs against an HTTPS allowlist to prevent SSRF. */
export function isAllowedPosterUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host === '0.0.0.0'
    ) {
      return null;
    }
    if (ALLOWED_POSTER_EXACT_HOSTS.has(host)) return parsed;
    if (ALLOWED_POSTER_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function slugifyLetterboxd(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

async function lookupViaTmdb(query: string, year?: number): Promise<MovieLookupCandidate[]> {
  const apiKey = process.env.TMDB_API_KEY?.trim();
  if (!apiKey) return [];

  const isBearer = apiKey.length > 45;
  const params = new URLSearchParams({
    query,
    include_adult: 'false',
    language: 'en-US',
    page: '1',
  });
  if (year) params.set('year', String(year));
  if (!isBearer) params.set('api_key', apiKey);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (isBearer) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(`https://api.themoviedb.org/3/search/movie?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return [];

  const data = (await res.json()) as {
    results?: Array<{
      id: number;
      title: string;
      release_date?: string;
      overview?: string;
      poster_path?: string | null;
    }>;
  };

  const topResults = (data.results ?? []).slice(0, 6);
  return Promise.all(
    topResults.map(async (item): Promise<MovieLookupCandidate> => {
      let director = '';
      let runtimeMinutes: number | null = null;
      let tagline = '';
      try {
        const detailParams = new URLSearchParams({ append_to_response: 'credits' });
        if (!isBearer) detailParams.set('api_key', apiKey);
        const detailRes = await fetch(
          `https://api.themoviedb.org/3/movie/${item.id}?${detailParams.toString()}`,
          { headers, signal: AbortSignal.timeout(4000) }
        );
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as {
            runtime?: number;
            tagline?: string;
            credits?: { crew?: Array<{ job?: string; name?: string }> };
          };
          runtimeMinutes = detail.runtime && detail.runtime > 0 ? detail.runtime : null;
          tagline = detail.tagline ?? '';
          director = detail.credits?.crew?.find((c) => c.job === 'Director')?.name ?? '';
        }
      } catch {
        // Ignore optional credit/runtime enrichment errors
      }

      const releaseYear = item.release_date ? Number.parseInt(item.release_date.slice(0, 4), 10) : null;
      return {
        id: `tmdb_${item.id}`,
        title: item.title,
        year: Number.isFinite(releaseYear) ? releaseYear : null,
        director,
        runtimeMinutes,
        tagline,
        overview: item.overview ?? '',
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : '',
        letterboxdUrl: `https://letterboxd.com/film/${slugifyLetterboxd(item.title)}/`,
        source: 'tmdb',
      };
    })
  );
}

async function lookupViaItunes(query: string, year?: number): Promise<MovieLookupCandidate[]> {
  try {
    const searchTerm = year ? `${query} ${year}` : query;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(searchTerm)}&entity=movie&limit=8&country=US`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      results?: Array<{
        trackId?: number;
        trackName?: string;
        artistName?: string;
        releaseDate?: string;
        trackTimeMillis?: number;
        artworkUrl100?: string;
        longDescription?: string;
        shortDescription?: string;
        primaryGenreName?: string;
      }>;
    };

    return (data.results ?? [])
      .filter((r) => Boolean(r.trackName))
      .slice(0, 6)
      .map((r) => {
        const releaseYear = r.releaseDate ? Number.parseInt(r.releaseDate.slice(0, 4), 10) : null;
        const posterUrl = r.artworkUrl100
          ? r.artworkUrl100.replace(/100x100bb\.(jpg|png|webp)$/i, '600x900bb.$1')
          : '';
        const runtimeMinutes = r.trackTimeMillis ? Math.round(r.trackTimeMillis / 60000) : null;
        return {
          id: `itunes_${r.trackId ?? Math.random().toString(36).slice(2)}`,
          title: r.trackName ?? query,
          year: Number.isFinite(releaseYear) ? releaseYear : null,
          director: r.artistName ?? '',
          runtimeMinutes,
          tagline: r.primaryGenreName ? `${r.primaryGenreName} feature` : '',
          overview: r.longDescription ?? r.shortDescription ?? '',
          posterUrl,
          letterboxdUrl: `https://letterboxd.com/film/${slugifyLetterboxd(r.trackName ?? query)}/`,
          source: 'itunes',
        };
      });
  } catch {
    return [];
  }
}

async function lookupViaWikipedia(query: string, year?: number): Promise<MovieLookupCandidate[]> {
  try {
    const searchQ = year ? `"${query}" ${year} film` : `"${query}" film`;
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      searchQ
    )}&gsrlimit=6&prop=pageimages|extracts&piprop=original|thumbnail&pithumbsize=500&exintro=1&explaintext=1&exsentences=3&format=json`;

    const res = await fetch(url, {
      headers: { 'User-Agent': 'NightmareCinemaApp/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid: number;
            title: string;
            index?: number;
            extract?: string;
            thumbnail?: { source: string };
            original?: { source: string };
          }
        >;
      };
    };

    const pages = Object.values(data.query?.pages ?? {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    const filmLike = pages.filter((p) => {
      const ext = (p.extract ?? '').toLowerCase();
      return (
        p.title.toLowerCase().includes(query.toLowerCase()) &&
        (ext.includes('film') || ext.includes('movie') || ext.includes('directed by'))
      );
    });
    const picked = filmLike.length > 0 ? filmLike : pages;

    return picked.slice(0, 4).map((page) => {
      const cleanTitle = page.title.replace(/\s*\([^)]*film[^)]*\)\s*$/i, '').trim();
      const yearMatch = (page.extract ?? '').match(/\b(19[2-9]\d|20[0-2]\d)\b/);
      const parsedYear = yearMatch ? Number.parseInt(yearMatch[1], 10) : null;
      return {
        id: `wiki_${page.pageid}`,
        title: cleanTitle,
        year: parsedYear,
        director: '',
        runtimeMinutes: null,
        tagline: 'Encyclopedia film entry',
        overview: page.extract ?? '',
        posterUrl: page.thumbnail?.source ?? page.original?.source ?? '',
        letterboxdUrl: `https://letterboxd.com/film/${slugifyLetterboxd(cleanTitle)}/`,
        source: 'wikipedia',
      };
    });
  } catch {
    return [];
  }
}

async function lookupViaLetterboxdUrl(rawUrl: string): Promise<{
  candidate: MovieLookupCandidate | null;
  fallbackQuery: string;
}> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('letterboxd.com')) {
      return { candidate: null, fallbackQuery: '' };
    }
    const slugMatch = parsed.pathname.match(/\/film\/([^/]+)/);
    const slugTitle = slugMatch ? slugMatch[1].replace(/-/g, ' ') : '';

    const res = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NightmareCinema/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { candidate: null, fallbackQuery: slugTitle };
    }

    const html = await res.text();
    const ogTitle = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i)?.[1];
    const ogImage = html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i)?.[1];
    const ogDesc = html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i)?.[1];
    const ldJsonRaw = html.match(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];

    let director = '';
    let year: number | null = null;
    if (ldJsonRaw) {
      try {
        const cleaned = ldJsonRaw.replace(/\/\*[\s\S]*?\*\//g, '').trim();
        const ld = JSON.parse(cleaned) as {
          director?: Array<{ name?: string }> | { name?: string };
          releasedEvent?: Array<{ startDate?: string }>;
        };
        if (Array.isArray(ld.director) && ld.director[0]?.name) {
          director = ld.director[0].name;
        } else if (ld.director && !Array.isArray(ld.director) && ld.director.name) {
          director = ld.director.name;
        }
        const startDate = ld.releasedEvent?.[0]?.startDate;
        if (startDate) {
          const parsedY = Number.parseInt(startDate.slice(0, 4), 10);
          if (Number.isFinite(parsedY)) year = parsedY;
        }
      } catch {
        // Ignore LD-JSON parse error
      }
    }

    if (!ogTitle) {
      return { candidate: null, fallbackQuery: slugTitle };
    }

    const decodedTitle = decodeHtmlEntities(ogTitle);
    const titleYearMatch = decodedTitle.match(/^(.*?)\s*\((\d{4})\)\s*$/);
    const title = titleYearMatch ? titleYearMatch[1].trim() : decodedTitle;
    if (!year && titleYearMatch) {
      year = Number.parseInt(titleYearMatch[2], 10);
    }

    return {
      candidate: {
        id: `lb_${slugMatch?.[1] ?? Date.now()}`,
        title,
        year,
        director,
        runtimeMinutes: null,
        tagline: '',
        overview: ogDesc ? decodeHtmlEntities(ogDesc) : '',
        posterUrl: ogImage ?? '',
        letterboxdUrl: parsed.toString(),
        source: 'letterboxd',
      },
      fallbackQuery: title,
    };
  } catch {
    return { candidate: null, fallbackQuery: '' };
  }
}

/** Runs the hybrid search pipeline and deduplicates candidates by title + year. */
export async function lookupMovies(options: {
  query: string;
  year?: number;
  letterboxdUrl?: string;
}): Promise<{
  tmdbConfigured: boolean;
  query: string;
  results: MovieLookupCandidate[];
}> {
  const tmdbConfigured = Boolean(process.env.TMDB_API_KEY?.trim());
  const results: MovieLookupCandidate[] = [];
  let effectiveQuery = options.query;

  if (options.letterboxdUrl) {
    const lb = await lookupViaLetterboxdUrl(options.letterboxdUrl);
    if (lb.candidate) results.push(lb.candidate);
    if (!effectiveQuery && lb.fallbackQuery) effectiveQuery = lb.fallbackQuery;
  }

  if (effectiveQuery) {
    if (tmdbConfigured) {
      results.push(...(await lookupViaTmdb(effectiveQuery, options.year)));
    }
    if (results.length < 3) {
      const [itunesResults, wikiResults] = await Promise.all([
        lookupViaItunes(effectiveQuery, options.year),
        lookupViaWikipedia(effectiveQuery, options.year),
      ]);
      results.push(...itunesResults, ...wikiResults);
    }
  }

  const seen = new Set<string>();
  const unique: MovieLookupCandidate[] = [];
  for (const item of results) {
    const key = `${item.title.toLowerCase()}::${item.year ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }

  return {
    tmdbConfigured,
    query: effectiveQuery,
    results: unique.slice(0, 8),
  };
}
