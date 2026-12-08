/**
 * Nightmare Cinema HTTP Server (`server.ts`)
 *
 * Runs on port 3000 (or `PORT` env var) in both development (`npm run dev`)
 * and production (`npm start`).
 *
 * Route overview:
 *   GET  /api/health                             Server & TMDB key status check
 *   GET  /api/movie-lookup                       Hybrid film metadata & poster lookup
 *   GET  /api/poster-proxy                       HTTPS allowlisted image proxy for 16-bit dithering
 *   POST /api/drive-archive/parse                Unpacks & caches a Google Drive Discrub `.zip`
 *   GET  /api/drive-archive/:fileId/messages.json Serves cached normalized evening messages
 *   GET  /api/drive-archive/:fileId/media/*      Serves extracted `.zip` avatars, emojis, and media
 */

import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ensureDriveArchiveCached,
  getCachedDriveArchiveMessagesPath,
  getCachedDriveMediaPath,
  isValidDriveFileId,
} from './server/driveArchive.ts';
import { isAllowedPosterUrl, lookupMovies } from './server/movieLookup.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT ?? 3000);
  const archiveRootDir = path.resolve(__dirname, 'archive_data');

  app.use(express.json({ limit: '1mb' }));

  // --- Health & Metadata Proxy Routes ----------------------------------------

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      tmdbConfigured: Boolean(process.env.TMDB_API_KEY?.trim()),
    });
  });

  app.get('/api/movie-lookup', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawYear = typeof req.query.year === 'string' ? Number.parseInt(req.query.year, 10) : undefined;
    const letterboxdUrl =
      typeof req.query.letterboxdUrl === 'string' ? req.query.letterboxdUrl.trim() : '';
    const year = rawYear && Number.isFinite(rawYear) ? rawYear : undefined;

    try {
      const payload = await lookupMovies({ query, year, letterboxdUrl });
      res.json(payload);
    } catch (error) {
      console.error('Movie lookup error:', error);
      res.status(500).json({ error: 'Movie metadata lookup failed.' });
    }
  });

  app.get('/api/poster-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const allowedUrl = isAllowedPosterUrl(rawUrl);
    if (!allowedUrl) {
      res.status(400).json({ error: 'Invalid or disallowed poster URL.' });
      return;
    }

    try {
      const upstream = await fetch(allowedUrl.toString(), {
        headers: { 'User-Agent': 'NightmareCinemaPosterProxy/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Upstream poster fetch failed.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') ?? 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        res.status(415).json({ error: 'URL did not return an image.' });
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.byteLength > 5 * 1024 * 1024) {
        res.status(413).json({ error: 'Poster image exceeds 5MB limit.' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buffer);
    } catch {
      res.status(502).json({ error: 'Failed to proxy poster image.' });
    }
  });

  // --- Google Drive Discrub .zip Archive Routes ------------------------------

  app.post('/api/drive-archive/parse', async (req, res) => {
    const rawInput = typeof req.body?.fileId === 'string' ? req.body.fileId.trim() : '';
    const rawToken =
      typeof req.headers['x-drive-access-token'] === 'string'
        ? req.headers['x-drive-access-token'].trim()
        : undefined;

    if (!isValidDriveFileId(rawInput)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      const meta = await ensureDriveArchiveCached(archiveRootDir, rawInput, rawToken);
      const messagesPath = getCachedDriveArchiveMessagesPath(archiveRootDir, rawInput);
      const messages = JSON.parse(fs.readFileSync(messagesPath, 'utf-8'));
      res.json({ meta, messages });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to unpack Discrub .zip archive from Google Drive.';
      res.status(422).json({ error: message });
    }
  });

  app.get('/api/drive-archive/:fileId/messages.json', async (req, res) => {
    const fileId = String(req.params.fileId ?? '').trim();
    if (!isValidDriveFileId(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      await ensureDriveArchiveCached(archiveRootDir, fileId);
      const messagesPath = getCachedDriveArchiveMessagesPath(archiveRootDir, fileId);
      if (!fs.existsSync(messagesPath)) {
        res.status(404).json({ error: 'Drive archive messages not found.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(messagesPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load Drive archive.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/drive-archive/:fileId/media/*', async (req, res) => {
    const fileId = String(req.params.fileId ?? '').trim();
    const relPath = String((req.params as Record<string, string>)[0] ?? '').trim();
    if (!isValidDriveFileId(fileId) || !relPath) {
      res.status(400).json({ error: 'Invalid media path.' });
      return;
    }

    try {
      await ensureDriveArchiveCached(archiveRootDir, fileId);
      const resolved = getCachedDriveMediaPath(archiveRootDir, fileId, relPath);
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'Media asset not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.sendFile(resolved);
    } catch {
      res.status(502).json({ error: 'Failed to serve Drive archive media.' });
    }
  });

  // --- Frontend Serving (Vite Dev Middleware vs Production Static Bundle) ----

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use('/src/assets', express.static(path.resolve(distDir, 'src/assets')));
    app.get('*', (_req, res) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Nightmare Cinema server listening on http://localhost:${port}`);
  });
}

startServer();
