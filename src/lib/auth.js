// Edit protection with multiple user accounts. The site is public and
// read-only by default; mutations (recipes, pantry, user management) require a
// logged-in account; only admins manage accounts.
//
// Login is only possible once at least one account exists, or single sign-on
// (oidc.js) is configured and can create one. The first admin is
// bootstrapped from AUTH_USER/AUTH_PASSWORD; further accounts are created in the
// UI. Sessions are stateless, signed cookies (HMAC-SHA256) - no server-side
// store. The signature binds the account's password hash, so changing a
// password invalidates that account's existing sessions.

import crypto from 'node:crypto';
import { getMeta, setMeta } from '../db.js';
import { oidcEnabled } from './oidc.js';
import {
  getUserById,
  getUserByUsername,
  verifyPassword,
  createUser,
  countUsers,
  publicUser,
} from '../models/users.js';

const COOKIE = 'epulonis-session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// Stable signing secret: AUTH_SECRET if set, otherwise a random one persisted
// in the database (survives restarts; rotating it logs everyone out).
function sessionSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  let s = getMeta('session_secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    setMeta('session_secret', s);
  }
  return s;
}

function sign(payload) {
  return crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
}

// Token layout: "<userId>.<issuedAt>.<signature>"
function makeToken(user) {
  const payload = `${user.id}.${Date.now()}`;
  return `${payload}.${sign(`${payload}.${user.pass_hash.slice(0, 16)}`)}`;
}

function userFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [idStr, issued, sig] = parts;
  const ts = Number(issued);
  if (!Number.isInteger(Number(idStr)) || !Number.isFinite(ts)) return null;
  if (Date.now() - ts >= MAX_AGE_MS) return null;

  const user = getUserById(Number(idStr));
  if (!user) return null;

  const expected = sign(`${idStr}.${issued}.${user.pass_hash.slice(0, 16)}`);
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return user;
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

// Failed-login throttling: after MAX_FAILS failed attempts from one client
// within FAIL_WINDOW_MS, further attempts are rejected until the window ends.
// In-memory (single process), so online password guessing stays capped without
// any persistent state. Behind a reverse proxy req.ip follows X-Forwarded-For
// (trust proxy is on), so clients are told apart correctly.
const MAX_FAILS = 10;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const loginFails = new Map(); // ip -> { count, start }

export function loginBlocked(ip) {
  const w = loginFails.get(ip);
  if (!w) return false;
  if (Date.now() - w.start > FAIL_WINDOW_MS) {
    loginFails.delete(ip);
    return false;
  }
  return w.count >= MAX_FAILS;
}

export function recordLoginFailure(ip) {
  // Sweep stale entries once the map grows, so rotating IPs cannot leak memory.
  if (loginFails.size > 1000) {
    for (const [k, w] of loginFails) {
      if (Date.now() - w.start > FAIL_WINDOW_MS) loginFails.delete(k);
    }
  }
  const w = loginFails.get(ip);
  if (!w || Date.now() - w.start > FAIL_WINDOW_MS) {
    loginFails.set(ip, { count: 1, start: Date.now() });
  } else {
    w.count += 1;
  }
}

export function resetLoginFailures(ip) {
  loginFails.delete(ip);
}

// Editing is only available once an account exists, or SSO can create one.
export function loginPossible() {
  return countUsers() > 0 || oidcEnabled();
}

// Returns the full user row for a request (cached on req), or null.
export function currentUser(req) {
  if (req._user !== undefined) return req._user;
  req._user = userFromToken(readCookie(req, COOKIE)) || null;
  return req._user;
}

// Verifies credentials and returns the user row, or null.
export function authenticate(username, password) {
  const user = getUserByUsername(username);
  if (!user) {
    // Equalize timing a little so missing vs. wrong-password look similar.
    crypto.scryptSync(String(password ?? ''), 'x', 64);
    return null;
  }
  return verifyPassword(user, password) ? user : null;
}

export function setSessionCookie(res, req, user) {
  const secure = req.secure ? ' Secure;' : '';
  res.append(
    'Set-Cookie',
    `${COOKIE}=${makeToken(user)}; Path=/; Max-Age=${Math.floor(MAX_AGE_MS / 1000)}; HttpOnly; SameSite=Lax;${secure}`
  );
}

export function clearSessionCookie(res, req) {
  const secure = req.secure ? ' Secure;' : '';
  res.append('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax;${secure}`);
}

// Single sign-on: the round trip's checks (state, nonce, PKCE verifier, next)
// ride in a short-lived signed cookie, so SSO stays as stateless as the session.
// Lax is enough: the provider returns with a top-level GET.
const SSO_FLOW_COOKIE = 'epulonis-sso-flow';
const SSO_FLOW_MAX_AGE_S = 10 * 60;
// The ID token is kept only as the hint for logging out at the provider.
const SSO_ID_COOKIE = 'epulonis-sso-id';

function setCookie(res, req, name, value, maxAgeS) {
  const secure = req.secure ? ' Secure;' : '';
  res.append('Set-Cookie', `${name}=${value}; Path=/; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax;${secure}`);
}

export function setSsoFlowCookie(res, req, flow) {
  const data = Buffer.from(JSON.stringify({ ...flow, at: Date.now() })).toString('base64url');
  setCookie(res, req, SSO_FLOW_COOKIE, `${data}.${sign(`sso.${data}`)}`, SSO_FLOW_MAX_AGE_S);
}

// Reads and clears the flow cookie; null if missing, tampered or expired.
export function takeSsoFlow(req, res) {
  const raw = readCookie(req, SSO_FLOW_COOKIE);
  setCookie(res, req, SSO_FLOW_COOKIE, '', 0);
  if (!raw) return null;
  const [data, sig] = raw.split('.');
  const expected = sign(`sso.${data}`);
  if (!sig || sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const flow = JSON.parse(Buffer.from(data, 'base64url').toString());
    return Date.now() - flow.at < SSO_FLOW_MAX_AGE_S * 1000 ? flow : null;
  } catch {
    return null;
  }
}

export function setSsoIdCookie(res, req, idToken) {
  setCookie(res, req, SSO_ID_COOKIE, idToken, Math.floor(MAX_AGE_MS / 1000));
}

// Reads and clears the ID token cookie (on logout).
export function takeSsoIdToken(req, res) {
  const token = readCookie(req, SSO_ID_COOKIE);
  if (token) setCookie(res, req, SSO_ID_COOKIE, '', 0);
  return token;
}

const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

// Sliding session: a cookie older than a day is reissued, so an account that is
// used at least once per MAX_AGE stays logged in (the app relies on this).
function refreshSession(req, res, user) {
  if (req.method === 'POST' && req.path === '/logout') return;
  const issued = Number(String(readCookie(req, COOKIE)).split('.')[1]);
  if (Date.now() - issued < REFRESH_AFTER_MS) return;
  setSessionCookie(res, req, user);
  const idToken = readCookie(req, SSO_ID_COOKIE);
  if (idToken) setSsoIdCookie(res, req, idToken);
}

// Middleware: expose the auth state to every view.
export function attachAuth(req, res, next) {
  const user = currentUser(req);
  if (user) refreshSession(req, res, user);
  req.user = user;
  res.locals.user = publicUser(user);
  res.locals.authed = !!user;
  res.locals.isAdmin = !!(user && user.is_admin);
  res.locals.loginAvailable = loginPossible();
  next();
}

// Middleware: guard a mutating page route.
export function requireAuth(req, res, next) {
  if (currentUser(req)) return next();
  if (!loginPossible()) return res.redirect('/');
  return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl || '/')}`);
}

// Middleware: guard an admin-only page route (user management). Logged-in
// non-admins get a 403; logged-out visitors are sent to the login page first.
export function requireAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) {
    if (!loginPossible()) return res.redirect('/');
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl || '/')}`);
  }
  if (!user.is_admin) {
    return res.status(403).render('error', {
      title: req.t('title_error'),
      message: req.t('err_admin_only'),
    });
  }
  return next();
}

// Middleware: guard a mutating API route (JSON instead of a redirect).
export function requireAuthApi(req, res, next) {
  if (currentUser(req)) return next();
  return res.status(loginPossible() ? 401 : 403).json({ ok: false, error: 'auth_required' });
}

// Create the first admin from AUTH_USER/AUTH_PASSWORD if it doesn't exist yet.
// Once created, the account is managed through the UI (env no longer overrides).
export function bootstrapAdmin() {
  const password = process.env.AUTH_PASSWORD;
  if (!password) return; // no bootstrap -> read-only until an account exists
  const username = (process.env.AUTH_USER || 'admin').trim();
  if (getUserByUsername(username)) return;
  const res = createUser({ username, password, display_name: username, is_admin: 1 });
  if (res.user) console.log(`Bootstrapped admin account "${username}" from AUTH_PASSWORD.`);
  else console.error('Could not bootstrap admin account:', res.error);
}
