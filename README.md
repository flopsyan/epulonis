# Epulonis

This project is vibe-coded: the code was written with AI (Claude Code).

**Epulonis** is a **self-hosted recipe platform** for collecting, searching and cooking your own
recipes - with a servings calculator and a live match against your own pantry. It runs with a single
`docker compose up` and stores everything permanently in a SQLite database.

![Overview page](docs/screenshot-overview.png)

---

## Features

- **Create & edit recipes** through a flexible form: title, image, short description, servings,
  active, cook/bake and resting time, difficulty, any number of ingredients and steps, tags and free-form notes
  (e.g. “put the chicken breast in the fridge the day before”).
- **Overview page** with a card layout and **tag filtering**.
- **Search with title priority:** title matches always rank above matches that only appear in the
  recipe text (ingredients, steps, notes). A search for *lemon* returns the *Lemon Cake* first, and
  only then recipes that merely use lemon as an ingredient.
- **Live search suggestions** as you type.
- **Servings calculator:** change the number of servings and all amounts recalculate automatically.
- **Pantry:** record what you have at home (in grams, litres, pieces …). Every recipe then shows
  **live** whether an ingredient is *in stock*, *too little* or *missing* - including automatic
  amount/unit conversion (g/kg, ml/l) and singular/plural tolerance (e.g. *Zitrone* ↔ *Zitronen*, *Ei* ↔ *Eier*).
- **Best-before dates:** one item can hold several packs with their own amount and date. The list
  shows the total, the earliest date and a split bar with the amount per pack; the link under the
  date opens every pack. A calendar at the top shows what is expired or due on each of the next
  7 days. A filter above the list narrows it down.
- **Subtract from pantry:** the minus next to an item books what you used and lets you pick the pack.
  After cooking, one click on the recipe opens a dialog pre-filled with the (scaled) ingredient
  amounts. Add or remove entries and tweak the amounts you actually used, then confirm - the matching
  pantry items are reduced automatically (with unit conversion).
- **Accounts & edit protection (login):** public and read-only by default; editing requires a login.
  Add accounts for friends (all with equal rights), each with a **profile** (display name, avatar,
  password). Recipes show their **creator**. Ideal behind a reverse proxy - visitors browse, members edit.
- **Light & dark mode** with a switch in the footer (defaults to **System**).
- **German UI.**
- **Images from the web** via URL, with an elegant placeholder if an image fails to load.
- **Demo data** (3 recipes + a stocked pantry) is created automatically on first start.
- Fully **responsive** - works on a laptop and on your phone in the kitchen.

| Recipe with servings calculator & pantry match | Dark mode |
| --- | --- |
| ![Recipe detail](docs/screenshot-recipe.png) | ![Dark mode](docs/screenshot-dark.png) |

---

## Quick start with Docker (recommended)

Requirements: Docker and Docker Compose.

```bash
git clone https://github.com/flopsyan/epulonis.git
cd epulonis

# optional: adjust settings
cp .env.example .env

docker compose up -d --build
```

The platform is then available at **http://localhost:3000**.

The data lives in the Docker volume `epulonis_recipe-data` and survives updates.

Stop / update:

```bash
docker compose down                 # stop
docker compose up -d --build        # rebuild & start after changes
```

---

## Run without Docker (for development)

Requirements: Node.js ≥ 20.

```bash
npm install
npm start
# -> http://localhost:3000
```

More scripts:

```bash
npm run dev      # restarts automatically on file changes
npm run seed     # seed demo data manually ( -- --force to override )
```

---

## Configuration

Everything is configured via environment variables (see `.env.example`):

| Variable        | Default     | Meaning |
| --------------- | ----------- | ------- |
| `PORT`          | `3000`      | Port the platform runs on |
| `SITE_NAME`     | `Epulonis`  | Name shown in the header and browser tab |
| `SEED_DEMO`     | `true`      | Seed demo data on the very first start |
| `DATA_DIR`      | `./data`    | Storage location of the SQLite database (without Docker) |
| `AUTH_PASSWORD` | *(empty)*   | Password for the first admin account. Empty + no account = whole site read-only |
| `AUTH_USER`     | `admin`     | Username for the first admin account |
| `AUTH_SECRET`   | *(random)*  | Optional secret for signing session cookies; a random one is stored in the DB if empty |
| `OIDC_ISSUER`   | *(empty)*   | Issuer URL of an OpenID Connect provider; enables single sign-on (see below) |
| `OIDC_CLIENT_ID` | *(empty)*  | Client ID at the provider |
| `OIDC_CLIENT_SECRET` | *(empty)* | Client secret at the provider |
| `OIDC_ADMIN_GROUP` | *(empty)* | If set, members of this provider group are admins (checked on every SSO login) |
| `OIDC_AUTO_CREATE` | `true`  | Create an account on the first SSO login if none matches the username |
| `OIDC_ONLY` | `false` | `true` = log in only through SSO: no password form, no password change, no local accounts |
| `TZ` | `Europe/Berlin` | Time zone for "today" in the best-before box (Docker; without Docker the system's) |
| `ANDROID_CERT_SHA256` | *(official app key)* | Signing key fingerprints (comma separated) of Android app builds that may open this site's links |

> Demo data is only created **once**. If you later empty the database, nothing comes back
> unexpectedly. For an empty start, set `SEED_DEMO=false`.

### Accounts & edit protection (login)

The site is **read-only by default**. Set `AUTH_PASSWORD` (and optionally `AUTH_USER`) to bootstrap
the first **admin account** on the first start, then log in via the **Log in** button in the header
(or at `/login`).

- As long as `AUTH_PASSWORD` is empty **and** no account exists, **nobody** can edit - the site is
  read-only for everyone.
- Visitors can always browse everything; creating/editing recipes, changing the pantry and
  subtracting from it require a login.
- **Multiple users:** open the avatar menu (top right) → **Settings** to add or remove accounts.
  Every account can edit recipes and the pantry; only admins manage accounts.
- **Profile:** avatar menu → **Profile** to set a display name, upload an avatar (resized in the
  browser, stored in the DB) and change your password.
- Recipes show their **creator** in the recipe header.
- Login uses a signed, `HttpOnly` session cookie (valid 30 days, renewed while you use the site).
  Changing a password invalidates that account's existing sessions.

This pairs well with a reverse proxy: expose the site publicly for reading and keep editing behind
your own login.

### Single sign-on (OIDC, e.g. Keycloak)

Optional. With `OIDC_ISSUER` set, the login page offers **Log in with SSO** next to the password
form, which stays as a fallback unless `OIDC_ONLY=true`. Without it, nothing changes.

1. Create a client at the provider (in Keycloak: *Clients → Create client*, OpenID Connect,
   *Client authentication* on, *Standard flow* only).
2. Valid redirect URI `https://<your-host>/auth/callback`, valid post logout redirect URI
   `https://<your-host>/*`, PKCE method `S256`.
3. Set `OIDC_ISSUER` (Keycloak: `https://<keycloak-host>/realms/<realm>`), `OIDC_CLIENT_ID` and
   `OIDC_CLIENT_SECRET`.
4. For admin rights from the provider, add a *Group Membership* mapper with the claim name
   `groups` to the client (Keycloak: *Client scopes → <client>-dedicated*) and set
   `OIDC_ADMIN_GROUP`.

How accounts are matched:

- The first SSO login links the local account with the same username, or creates a new one
  (disable with `OIDC_AUTO_CREATE=false`). From then on the account is bound to the provider's
  user ID, so renaming at the provider does not matter.
- Matching by username trusts the provider's usernames: keep self-registration off there.
- Accounts created by SSO have no password and can only log in through SSO.
- Switching to another provider or realm (a new `OIDC_ISSUER`) drops all existing links once at
  startup, so every account relinks by username on its next login.
- With `OIDC_ADMIN_GROUP` set, the provider decides who is admin, also for a linked local admin:
  add yourself to the group before your first SSO login.
- Logging out also ends the session at the provider.
- Behind a reverse proxy the callback URL is built from `X-Forwarded-Proto` and `X-Forwarded-Host`
  (or `Host`), so the proxy has to pass them on. Epulonis must reach the issuer under the same URL
  as the browser.

---

## How it works

- **Search & ranking:** the query is matched against the title, description, ingredients, steps,
  notes and tags. A title match weighs much more than all content matches combined, so the “real”
  match always stays on top. Case is ignored.
- **Servings calculator:** every ingredient stores its base amount. When the servings change, amounts
  are recomputed with the factor `new servings / base servings`.
- **Pantry match:** ingredient and pantry names are normalized (lowercase, simple English and German plural unification)
  and amounts are converted into a common base unit (mass → g, volume → ml, count → pcs). If the units
  don’t match (e.g. “tbsp” vs. “ml”), the ingredient is shown as in stock but without an amount
  comparison. Tip: use the same name as in the recipe ingredients for the match to work.

---

## Data & backup

All content lives in a single SQLite file.

- **With Docker:** in the volume `epulonis_recipe-data` (path inside the container:
  `/app/data/recipes.sqlite`).
  Back up e.g. with `docker run --rm -v epulonis_recipe-data:/data -v "$PWD":/backup busybox tar czf /backup/recipes-backup.tgz -C /data .`
- **Without Docker:** in the `data/` folder (configurable via `DATA_DIR`). Just back up that folder.

---

## Project structure

```
epulonis/
├── src/
│   ├── server.js          # Express app, entry point
│   ├── db.js              # SQLite connection & schema
│   ├── seed.js            # demo data
│   ├── lib/               # slug, units & formatting helpers
│   ├── models/            # data access (recipes, tags, pantry)
│   └── routes/            # page and API routes
├── views/                 # EJS templates
├── public/                # CSS & client-side JavaScript
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## Tech

Node.js · Express · EJS (server-rendered) · better-sqlite3 · plain vanilla JS in the browser
(no build step). Deliberately lean and low on dependencies, so it’s easy to self-host and maintain.

## License

[Apache License 2.0](LICENSE)
