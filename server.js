const express = require('express');
const fetch = require('node-fetch');
const { URL } = require('url');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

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

// Simple GET /download?url=... endpoint that proxies and streams a video resource to the client.
// This will only proxy resources that appear to be video/* content types and will block known major platforms.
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

// Serve the static frontend (index.html) if desired
app.use(express.static(''));

app.listen(PORT, () => {
  console.log('SnapSave proxy listening on port ' + PORT);
  console.log('Blocklist: ' + BLOCKED_HOSTS.join(', '));
});
