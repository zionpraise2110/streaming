// StreamPulse server — zero-dependency static file server + HLS stream proxy.
//
// The proxy exists because many free-to-air streams don't send CORS headers
// (or require a specific User-Agent/Referrer), which blocks playback from a
// browser. /proxy fetches upstream on the server, adds CORS headers, and
// rewrites HLS playlists so every segment/key request also flows through it.
//
// Usage: node server.mjs [port]     (default 8787)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.argv[2] || process.env.PORT || '8787', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const PROXY_TIMEOUT_MS = 20000;

function proxyUrl(target, ua, ref) {
  let u = `/proxy?url=${encodeURIComponent(target)}`;
  if (ua) u += `&ua=${encodeURIComponent(ua)}`;
  if (ref) u += `&ref=${encodeURIComponent(ref)}`;
  return u;
}

// Rewrite an HLS playlist so all URIs point back at this proxy.
function rewritePlaylist(text, baseUrl, ua, ref) {
  const abs = (u) => {
    try { return new URL(u, baseUrl).href; } catch { return u; }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) {
        // Rewrite URI="..." attributes (encryption keys, init segments, alt media).
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${proxyUrl(abs(u), ua, ref)}"`);
      }
      return proxyUrl(abs(t), ua, ref);
    })
    .join('\n');
}

async function handleProxy(req, res, query) {
  const target = query.get('url');
  const ua = query.get('ua') || null;
  const ref = query.get('ref') || null;
  if (!target || !/^https?:\/\//i.test(target)) {
    res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
    return res.end('Bad url');
  }

  const headers = { 'User-Agent': ua || DEFAULT_UA, Accept: '*/*' };
  if (ref) { headers.Referer = ref; headers.Origin = new URL(ref).origin; }
  if (req.headers.range) headers.Range = req.headers.range;

  let upstream;
  try {
    upstream = await fetch(target, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
  } catch (err) {
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
    return res.end(`Upstream fetch failed: ${err.message}`);
  }

  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': '*',
  };
  if (!upstream.ok && upstream.status !== 206) {
    res.writeHead(upstream.status, cors);
    return res.end(`Upstream returned ${upstream.status}`);
  }

  const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
  const finalUrl = upstream.url || target;
  const pathname = new URL(finalUrl).pathname;

  // Only *candidates* — the body is what decides. CDNs routinely serve HLS
  // encryption keys (raw 16-byte binaries) as application/vnd.apple.mpegurl;
  // rewriting one as text corrupts it and every segment fails to decrypt.
  const maybePlaylist =
    ctype.includes('mpegurl') ||
    ctype.includes('vnd.apple') ||
    /\.m3u8?(\?|$)/i.test(pathname);

  if (maybePlaylist && !/\.key(\?|$)/i.test(pathname)) {
    const buf = Buffer.from(await upstream.arrayBuffer());
    // A real playlist always begins with the #EXTM3U tag (after any BOM).
    const head = buf.subarray(0, 16).toString('utf8').replace(/^﻿/, '').trimStart();
    if (head.startsWith('#EXTM3U')) {
      res.writeHead(200, {
        ...cors,
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-store',
      });
      return res.end(rewritePlaylist(buf.toString('utf8'), finalUrl, ua, ref));
    }
    // Not actually a playlist — pass the bytes through untouched.
    res.writeHead(upstream.status, {
      ...cors,
      'Content-Type': ctype || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }

  const passthrough = {
    ...cors,
    'Content-Type': ctype || 'application/octet-stream',
    'Cache-Control': 'no-store',
  };
  // fetch() transparently decompresses gzip/br responses, so the upstream
  // Content-Length describes the *compressed* size and no longer matches the
  // bytes we forward. Copying it makes Node truncate/kill the connection.
  // Only pass it through when the upstream body was not encoded.
  const encoding = (upstream.headers.get('content-encoding') || '').toLowerCase();
  const len = upstream.headers.get('content-length');
  if (len && (!encoding || encoding === 'identity')) passthrough['Content-Length'] = len;
  const crange = upstream.headers.get('content-range');
  if (crange) passthrough['Content-Range'] = crange;
  res.writeHead(upstream.status, passthrough);
  if (!upstream.body) return res.end();
  Readable.fromWeb(upstream.body)
    .on('error', () => res.destroy())
    .pipe(res);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(ROOT, path.normalize(rel));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.json' ? 'no-cache' : 'no-store',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    });
    return res.end();
  }
  if (pathname === '/proxy') {
    return handleProxy(req, res, searchParams).catch((err) => {
      if (!res.headersSent) res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
      res.end(`Proxy error: ${err.message}`);
    });
  }
  serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`StreamPulse running at http://localhost:${PORT}`);
});
