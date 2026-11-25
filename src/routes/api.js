import crypto from 'node:crypto';
import express from 'express';
import {
  searchRecipes,
  listRecipesFull,
  getRecipeBySlug,
  recipeImageUrl,
  createRecipe,
  updateRecipe,
  deleteRecipe,
  authorsWithCounts,
} from '../models/recipes.js';
import { allTagsWithCounts } from '../models/tags.js';
import {
  consumePantry,
  pantryMap,
  pantryWithExpiry,
  addPantry,
  editBatch,
  deleteBatch,
  deletePantry,
  consumePantryItem,
} from '../models/pantry.js';
import { publicUser, getUserById, verifyPassword, updateProfile, changePassword, hasPasswordUsers } from '../models/users.js';
import { requireAuthApi, currentUser, loginPossible, setSessionCookie } from '../lib/auth.js';
import { oidcEnabled, ssoOnly } from '../lib/oidc.js';
import { EXPIRY_WINDOW_DAYS, todayIso } from '../lib/expiry.js';

const router = express.Router();

function parseAmount(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function fail(req, res, status, key) {
  return res.status(status).json({ ok: false, error: req.t(key) });
}

// Live search for the search box (title priority, then content).
router.get('/search', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ query: q, results: [] });

  const results = searchRecipes(q)
    .slice(0, 8)
    .map((r) => ({
      title: r.title,
      slug: r.slug,
      description: r.description,
      image_url: r.image_url,
      difficulty: r.difficulty,
      tags: r.tags,
      titleMatch: Boolean(r._titleMatch),
    }));

  res.json({ query: q, results });
});

// Subtract used amounts from the pantry (requires login). batchId picks the
// best-before batch to take from first.
// Body: { items: [{ name, amount, unit, batchId }] }
router.post('/pantry/consume', requireAuthApi, (req, res) => {
  const raw = Array.isArray(req.body?.items) ? req.body.items : [];
  const items = raw
    .map((i) => ({
      name: String(i?.name || '').trim(),
      amount: parseAmount(i?.amount),
      unit: String(i?.unit || '').trim(),
      batchId: i?.batchId,
    }))
    .filter((i) => i.name && i.amount != null && i.amount > 0);

  const results = consumePantry(items);
  res.json({ ok: true, results, pantry: pantryMap() });
});

// --- Native app ------------------------------------------------------------
// The contract is documented in the Coding agent's "Epulonis API" note.

function meJson(u) {
  return u ? { ...publicUser(u), has_password: !!u.pass_hash && !ssoOnly() } : null;
}

router.get('/me', (req, res) => {
  res.json({
    ok: true,
    site_name: req.app.locals.siteName,
    user: meJson(currentUser(req)),
    login: { possible: loginPossible(), sso: oidcEnabled(), password: !ssoOnly() && hasPasswordUsers() },
  });
});

router.put('/profile', requireAuthApi, (req, res) => {
  const b = req.body || {};
  const user = currentUser(req);
  const newPass = ssoOnly() ? '' : String(b.new_password || '');
  if (newPass) {
    if (!verifyPassword(user, b.current_password)) return fail(req, res, 400, 'err_current');
    if (newPass !== String(b.confirm_password || '')) return fail(req, res, 400, 'err_mismatch');
    const r = changePassword(user.id, newPass);
    if (r.error) return fail(req, res, 400, `err_${r.error}`);
  }
  updateProfile(user.id, {
    display_name: b.display_name ?? user.display_name,
    avatar: b.avatar ?? user.avatar,
  });
  const fresh = getUserById(user.id);
  // A new password changes the session signature.
  if (newPass) setSessionCookie(res, req, fresh);
  res.json({ ok: true, user: meJson(fresh) });
});

// Uploaded pictures are data URLs in the recipe row; the app gets a cacheable
// URL instead, so the recipe list stays small.
const UPLOAD_RE = /^data:(image\/(?:jpeg|png|webp|gif));base64,/;
const imageHash = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);

function imageOf(r) {
  const url = r.image_url || '';
  if (!url.startsWith('data:')) return url;
  return UPLOAD_RE.test(url) ? `/api/recipes/${r.id}/image?v=${imageHash(url)}` : '';
}

// SQLite's datetime('now') is UTC without a zone.
const isoUtc = (s) => (s ? `${s.replace(' ', 'T')}Z` : null);

function recipeJson(r) {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    image: imageOf(r),
    servings: r.servings,
    servings_unit: r.servings_unit,
    prep_time: r.prep_time,
    cook_time: r.cook_time,
    rest_time: r.rest_time,
    difficulty: r.difficulty,
    notes: r.notes,
    author_id: r.author_id,
    author_name: r.author_name,
    tags: r.tags,
    ingredients: r.ingredients.map((i) => ({ amount: i.amount, unit: i.unit, name: i.name, note: i.note })),
    steps: r.steps.map((s) => s.text),
    created_at: isoUtc(r.created_at),
    updated_at: isoUtc(r.updated_at),
  };
}

function authorJson(a) {
  return { id: a.id, username: a.username, display_name: a.display_name, avatar: a.avatar, count: a.count };
}

// JSON body -> the shape createRecipe/updateRecipe sanitize. A missing image_url
// keeps the current picture, so the app need not send a stored upload back.
function recipeBody(b, current) {
  const tags = Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',');
  return {
    ...b,
    image_url: b.image_url === undefined ? current?.image_url || '' : b.image_url,
    tags: tags.map((t) => String(t).trim()).filter(Boolean),
    ingredients: (Array.isArray(b.ingredients) ? b.ingredients : []).filter((i) => i && typeof i === 'object'),
    steps: (Array.isArray(b.steps) ? b.steps : []).map((s) => (typeof s === 'string' ? s : s?.text)),
  };
}

// Everything at once: the app keeps it for offline use and filters and
// searches on the device.
router.get('/recipes', (req, res) => {
  res.json({
    ok: true,
    recipes: listRecipesFull().map(recipeJson),
    tags: allTagsWithCounts(),
    authors: authorsWithCounts().map(authorJson),
  });
});

router.get('/recipes/:id/image', (req, res) => {
  const url = recipeImageUrl(Number(req.params.id));
  const m = url && UPLOAD_RE.exec(url);
  if (!m) return res.status(404).end();
  res.set('Content-Type', m[1]);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', req.query.v === imageHash(url) ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.send(Buffer.from(url.slice(m[0].length), 'base64'));
});

function recipeResponse(res, recipe, status = 200) {
  res.status(status).json({
    ok: true,
    recipe: recipeJson(recipe),
    author: publicUser(recipe.author_id ? getUserById(recipe.author_id) : null),
  });
}

router.get('/recipes/:slug', (req, res) => {
  const recipe = getRecipeBySlug(req.params.slug);
  if (!recipe) return fail(req, res, 404, 'api_recipe_missing');
  recipeResponse(res, recipe);
});

router.post('/recipes', requireAuthApi, (req, res) => {
  const b = req.body || {};
  if (!String(b.title || '').trim()) return fail(req, res, 400, 'api_title_required');
  const user = currentUser(req);
  const slug = createRecipe({
    ...recipeBody(b),
    author_id: user.id,
    author_name: user.display_name || user.username,
  });
  recipeResponse(res, getRecipeBySlug(slug), 201);
});

router.put('/recipes/:slug', requireAuthApi, (req, res) => {
  const b = req.body || {};
  const recipe = getRecipeBySlug(req.params.slug);
  if (!recipe) return fail(req, res, 404, 'api_recipe_missing');
  if (!String(b.title || '').trim()) return fail(req, res, 400, 'api_title_required');
  const slug = updateRecipe(recipe.id, recipeBody(b, recipe));
  recipeResponse(res, getRecipeBySlug(slug));
});

router.delete('/recipes/:slug', requireAuthApi, (req, res) => {
  const recipe = getRecipeBySlug(req.params.slug);
  if (!recipe) return fail(req, res, 404, 'api_recipe_missing');
  deleteRecipe(recipe.id);
  res.json({ ok: true });
});

// The pantry as the page shows it; `today` is the server's date, so app and
// web agree on what counts as expired.
function pantryJson() {
  const today = todayIso();
  return {
    today,
    window_days: EXPIRY_WINDOW_DAYS,
    items: pantryWithExpiry(today).map((i) => ({
      id: i.id,
      name: i.name,
      name_norm: i.name_norm,
      unit: i.unit,
      amount: i.amount,
      best_before: i.best_before,
      expiry: i.expiry,
      batches: i.batches,
    })),
  };
}

const pantryOk = (res) => res.json({ ok: true, ...pantryJson() });

router.get('/pantry', (req, res) => pantryOk(res));

router.post('/pantry', requireAuthApi, (req, res) => {
  const b = req.body || {};
  if (!String(b.name || '').trim()) return fail(req, res, 400, 'api_name_required');
  const result = addPantry({ name: b.name, amount: b.amount, unit: b.unit, best_before: b.best_before });
  if (result?.error === 'unit') {
    return res.status(400).json({
      ok: false,
      error: `${req.t('p_unit_mismatch_1')} ${result.unit || req.t('p_unit_pieces')} ${req.t('p_unit_mismatch_2')}`,
    });
  }
  pantryOk(res);
});

router.put('/pantry/batches/:id', requireAuthApi, (req, res) => {
  const b = req.body || {};
  const result = editBatch(Number(req.params.id), { amount: b.amount, unit: b.unit, best_before: b.best_before });
  if (!result) return fail(req, res, 404, 'api_missing');
  pantryOk(res);
});

router.delete('/pantry/batches/:id', requireAuthApi, (req, res) => {
  deleteBatch(Number(req.params.id));
  pantryOk(res);
});

router.post('/pantry/items/:id/consume', requireAuthApi, (req, res) => {
  const b = req.body || {};
  const result = consumePantryItem(Number(req.params.id), { amount: b.amount, unit: b.unit, batchId: b.batchId });
  if (result.status === 'missing') return fail(req, res, 404, 'api_missing');
  if (result.status === 'incompatible') return fail(req, res, 400, 'consume_unit_mismatch');
  pantryOk(res);
});

router.delete('/pantry/items/:id', requireAuthApi, (req, res) => {
  deletePantry(Number(req.params.id));
  pantryOk(res);
});

export default router;
