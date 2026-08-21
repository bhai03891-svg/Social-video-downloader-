const express = require('express');
const fetch = require('node-fetch');
const { URL } = require('url');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cors = require('cors');

require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configurable via environment
const RATE_WINDOW_MINUTES = parseInt(process.env.RATE_WINDOW_MINUTES || '15', 10);
const RATE_MAX = parseInt(process.env.RATE_MAX || '100', 10);
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || '*'; // comma-separated or '*' for any

// List of hostnames we block to avoid bypassing platform restrictions (YouTube, TikTok, Instagram, Facebook)
const BLOCKED_HOSTS = [
  'youtube.com', 'www.youtube.com', 'youtu.be', 'm.youtube.com',
  'tiktok.com', 'www.tiktok.com',
  'instagram.com', 'www.instagram.com',
  'facebook.com', 'www.facebook.com', 'fb.watch'
];

function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function isBlockedHost(value) {
  try {
    const u = new URL(value);
    const hostname = u.hostname.toLowerCase();
    return BLOCKED_HOSTS.some(b => hostname === b || hostname.endsWith('.' + b));
  } catch (e) {
    return true;
  }
}

// Security middlewares
app.use(helmet());

// CORS setup - allow configured origins
if (ALLOWED_ORIGINS === '*') {
  app.use(cors());
} else {
  const origins = ALLOWED_ORIGINS.split(',').map(s => s.trim());
  app.use(cors({ origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    if (origins.indexOf(origin) !== -1) {
      return callback(null, true);
    } else {
      return callback(new Error('Not allowed by CORS'));
    }
  }}));
}

// Basic rate limiting to prevent abuse
const limiter = rateLimit({
  windowMs: RATE_WINDOW_MINUTES * 60 * 1000,
  max: RATE_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests from this IP, please try again later.'
});
app.use(limiter);

app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// POST API: Accept JSON body { url: 'https://...' } and return JSON with a proxied download URL
app.post('/api/download', (req, res) => {
  const url = (req.body && req.body.url) || '';

  if (!url || !isHttpUrl(url)) {
    return res.status(400).json({ error: 'Invalid or missing url parameter' });
  }

  if (isBlockedHost(url)) {
    return res.status(403).json({ error: 'Downloads from this host are not allowed by this proxy.' });
  }

  // Construct download URL
  const downloadUrl = '/download?url=' + encodeURIComponent(url);
  res.json({ downloadUrl: downloadUrl });
});

// Existing GET /download?url=... endpoint that proxies and streams a video resource to the client.
app.get('/download', async (req, res) => {
  const url = req.query.url;

  if (!url || !isHttpUrl(url)) {
    return res.status(400).send('Invalid or missing url parameter');
  }

  if (isBlockedHost(url)) {
    return res.status(403).send('Downloads from this host are not allowed by this proxy.');
  }

  try {
    // Fetch upstream resource
    const upstream = await fetch(url, {
      headers: {
        'User-Agent': 'snap-save-proxy/1.0 (+https://github.com/bhai03891-svg/Social-video-downloader-)'
      },
      // follow redirects
      redirect: 'follow'
    });

    if (!upstream.ok) {
      return res.status(502).send('Upstream server responded with status ' + upstream.status);
    }

    const contentType = upstream.headers.get('content-type') || '';

    // Only allow video content types
    if (!contentType.startsWith('video/')) {
      return res.status(400).send('URL does not appear to be a direct video file (content-type=' + contentType + ')');
    }

    // Attempt to derive a filename from URL path
    let filename = 'video';
    try {
      const parsed = new URL(url);
      const base = path.basename(parsed.pathname) || '';
      if (base) filename = base;
      // Ensure filename has an extension if content-type suggests one
      if (!path.extname(filename)) {
        const ext = contentType.split('/')[1].split(';')[0];
        filename = filename + '.' + ext;
      }
    } catch (e) {
      filename = 'video';
    }

    // Set headers so browser downloads the streamed file
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'attachment; filename="' + filename.replace(/\"/g, '') + '"');

    // Stream upstream response directly to client
    upstream.body.pipe(res);

    upstream.body.on('error', (err) => {
      console.error('Upstream stream error', err);
      try { res.end(); } catch (e) {}
    });
  } catch (err) {
    console.error('Error proxying download', err);
    res.status(500).send('Internal server error: ' + err.message);
  }
});

// Serve the static frontend (index.html) if desired from repo root
app.use(express.static(''));

app.listen(PORT, () => {
  console.log('SnapSave proxy listening on port ' + PORT);
  console.log('Blocklist: ' + BLOCKED_HOSTS.join(', '));
});
