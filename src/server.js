import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import './db.js'; // initializes database & schema
import { seedDemo } from './seed.js';
import pagesRouter from './routes/pages.js';
import apiRouter from './routes/api.js';
import { formatAmount, formatTime, formatDate } from './lib/format.js';
import { makeT, clientStrings } from './lib/i18n.js';
import { attachAuth, loginPossible, bootstrapAdmin } from './lib/auth.js';
import { oidcEnabled, ssoOnly, forgetOtherIssuerLinks } from './lib/oidc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const app = express();
app.set('trust proxy', true);

// View engine (EJS) + templates
app.set('view engine', 'ejs');
app.set('views', path.join(projectRoot, 'views'));

// Helpers & constants available in templates
app.locals.siteName = process.env.SITE_NAME || 'Epulonis';
app.locals.formatAmount = formatAmount;
app.locals.formatTime = formatTime;
app.locals.formatDate = formatDate;
// Changes on every (re)start -> busts the browser cache for CSS/JS after deploys
app.locals.assetVersion = process.env.ASSET_VERSION || String(Date.now());

// Body parsers for forms and JSON (a bit of headroom for avatar data URLs)
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));

// Static files (CSS, client JS). Scripts revalidate so a deploy cannot leave a stale one behind.
app.use(
  '/static',
  express.static(path.join(projectRoot, 'public'), {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.js')) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

// Translations, navigation & search box for all views
const t = makeT();
// string table for the browser modules, safe to embed in a <script> tag
const i18nJson = JSON.stringify(clientStrings()).replace(/</g, '\\u003c');
app.use((req, res, next) => {
  req.t = t;
  res.locals.t = t;
  res.locals.i18nJson = i18nJson;
  res.locals.currentPath = req.path;
  res.locals.currentUrl = req.originalUrl;
  res.locals.searchQuery = req.query.q || '';
  next();
});

// Auth state (read-only vs. logged-in) for all views and route guards
app.use(attachAuth);

// Lets links to this site open in the Android app (Android App Links). The
// default is the official release key; set ANDROID_CERT_SHA256 for an own build.
const APP_CERTS = (process.env.ANDROID_CERT_SHA256 ||
  '5C:D1:06:51:0C:36:D2:5B:18:AF:60:13:AC:FB:39:94:3D:1A:2D:7B:7C:A2:57:EC:61:04:76:A7:D4:22:37:36')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'org.epulonis', sha256_cert_fingerprints: APP_CERTS },
  }]);
});

// Routes
app.use('/api', apiRouter);
app.use('/', pagesRouter);

// 404
app.use((req, res) => {
  res.status(404).render('404', { title: req.t('title_not_found') });
});

// Error handling
app.use((err, req, res, next) => {
  // The app expects JSON from /api, also for a body that is too large or broken.
  if (req.path.startsWith('/api/')) {
    const status = err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
    if (status === 500) console.error(err);
    const key = status === 413 ? 'api_too_large' : status === 400 ? 'api_bad_request' : 'api_error';
    return res.status(status).json({ ok: false, error: t(key) });
  }
  console.error(err);
  res.status(500).render('error', {
    title: t('title_error'),
    message: process.env.NODE_ENV === 'production' ? '' : String(err && err.stack ? err.stack : err),
  });
});

// Create the first admin account from AUTH_USER/AUTH_PASSWORD if needed
try {
  bootstrapAdmin();
} catch (e) {
  console.error('Could not bootstrap admin account:', e);
}
forgetOtherIssuerLinks();

// Seed demo data on startup if needed
if (process.env.SEED_DEMO !== 'false') {
  try {
    if (seedDemo()) console.log('Demo data seeded.');
  } catch (e) {
    console.error('Could not seed demo data:', e);
  }
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`${app.locals.siteName} is running at http://localhost:${port}`);
  if (loginPossible()) {
    console.log('Edit protection is ON - log in at /login to edit. Manage accounts under Settings.');
  } else {
    console.log('Edit protection: read-only mode (set AUTH_PASSWORD to bootstrap the first account).');
  }
  if (oidcEnabled()) console.log(`Single sign-on is ON (issuer ${process.env.OIDC_ISSUER}).`);
  if (ssoOnly()) console.log('Password login is OFF (OIDC_ONLY).');
});
