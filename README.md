# Bible Notes+

An installable, offline-capable Bible reading, journaling, Bible-lesson and AI Bible-study web app.
Built with plain **HTML, CSS and vanilla JavaScript**: no frameworks, no build step, no backend.

- 📖 **Holy Bible**: all 66 books, with Testament → Book → Chapter → Verse navigation, highlights in 6 colors, bookmarks, favorites, copy/share, notes on verses, reference and word search, reading history and progress.
- ⬇️ **Bible Downloads**: WEB, KJV, ASV and *Ang Biblia (1905, Tagalog)* can be downloaded in full for offline use (public domain), with progress, cancel, resume and delete. The **ESV** is read online through the official ESV API with your own free key.
- 📝 **Notes**: categories (Personal, Confidential, Bible Lessons and custom ones), a rich-text editor, autosave, pin, favorite, archive, trash/restore, search, sort, calendar, and Print/PDF.
- 🔒 **Confidential notes**: real AES-256-GCM encryption (Web Crypto) with a PIN and/or password, a recovery code, auto-lock, and an optional authenticator app (TOTP).
- ✨ **AI Bible Assistant** (Google Gemini): Q&A, explanations, devotionals, Bible studies, full sermons, topic studies, context, prayer help, and note summarizing/improving. Answers are grounded in the actual passage text, and every reference is checked.
- 📅 Reading plans, reminders, themes (Light, Dark, Sepia, Classic Bible, Warm, Custom), English and Filipino interface, and senior-friendly large controls.
- 💾 Versioned JSON backup and restore, with optional password encryption.

---

## 1. Run it on your PC (Windows)

You can open it three ways:

| How | What you get |
|---|---|
| **Double-click `index.html`** | Opens in Chrome or Edge straight from the folder. Everything works: Bible, downloads, notes, encryption, AI, backups. |
| **Double-click `Start Bible Notes+.bat`** | If Python is installed, starts a small local server at http://localhost:8080 and opens it. This adds **install as a desktop app** (Chrome/Edge address bar → Install) and the offline app cache. Without Python, it just opens `index.html`. |
| **Use the GitHub Pages link** (section 5) | The same app online, installable on PC and phone. |

Things to know when opening it straight from the folder:
- Notes are saved in the browser's storage for files on this PC. The website version (GitHub Pages or localhost) keeps its notes **separately**. To move notes between them, use **Settings → Storage & backup → Export / Restore**.
- "Check for updates" in Bible Downloads needs the website version. The built-in translation list still works.
- The AI and the ESV still need internet. The live services weren't tested from a disk-opened page (see `HANDOFF.md`).

### If you change the code
Opening from the folder uses `js/app.bundle.js`, a single packaged copy of all the `js/` files. After editing anything in `js/` or `data/`, rebuild it:
```bash
npm install     # once (installs esbuild)
npm run build
```
The website version (GitHub Pages or localhost) uses the `js/` files directly, so it doesn't need the build. Running the build keeps both versions the same.

## 2. Set up the ESV (default translation)

The ESV belongs to Crossway. Its free API is for **non-commercial use**, and its licence allows **at most 500 verses** to be stored on a device. Because of that, the ESV cannot be fully downloaded.

1. Create an account and an API application at <https://api.esv.org/account/create-application/>.
2. Copy the API key.
3. In the app, go to **Settings → Bible → ESV API key**, then press **Save & test**.

If there's no key or no internet, the app shows your *offline fallback translation* (WEB by default) and tells you so.

## 3. Set up the AI assistant (Gemini)

1. Get a free key at <https://aistudio.google.com/app/apikey>.
2. In the app, go to **Settings → AI**, paste the key, then press **Save & test**. This loads the models your key can use.
3. Choose a model.

Each user enters their **own** key, which is stored only in their browser. **No key is included in the code.**

### Optional: secure backend proxy
If you want users to have AI without their own key, run a small server that adds the key. Then enter its URL in **Settings → AI → Proxy URL**. The app will call:

- `GET  {proxy}/models` (returns Gemini's `models.list` JSON)
- `POST {proxy}/models/{model}:streamGenerateContent?alt=sse` (same body and SSE response as Gemini's API)

The proxy must add `x-goog-api-key` on the server side and should apply its own rate limiting.

## 4. Install as an app (PWA)

- **Android (Chrome):** open the site, tap **⋮ → Add to Home screen / Install app**.
- **Windows (Chrome/Edge):** use the install icon in the address bar.
- iPhone/iPad (Safari): Share → Add to Home Screen.

Offline, these keep working: the dashboard, notes, categories, bookmarks, highlights, progress, plans, saved AI conversations and lessons, settings, and downloaded Bibles.
These need internet: AI answers, downloading translations, the ESV (except up to 500 cached verses), and checking for translation updates.

---

## 5. Upload to GitHub and publish (Git command line, Windows)

### One-time setup
1. Install Git: <https://git-scm.com/download/win>. The default options are fine.
2. Create a GitHub account at <https://github.com> if you don't have one.
3. Open **Git Bash** (or PowerShell) and tell Git who you are:
   ```bash
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   ```

### Create the repository on GitHub
1. On GitHub, click **+ → New repository**.
2. Repository name: `bible-notes-plus`. Choose **Public**. GitHub Pages is free for public repositories.
3. **Don't** tick "Add a README" (this project already has one). Click **Create repository**.

### Push the project
```bash
cd "/d/Projects for Portfolio/Bible Notes+"      # Git Bash path (PowerShell: cd "D:\Projects for Portfolio\Bible Notes+")
git init
git add .
git commit -m "Bible Notes+ v1.0.0"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/bible-notes-plus.git
git push -u origin main
```
The first push opens a browser window asking you to sign in to GitHub. Approve it.

### Turn on GitHub Pages (free hosting)
1. In the repository, go to **Settings → Pages**.
2. Under **Build and deployment**, set Source to **Deploy from a branch**, Branch to **main**, and folder to **/ (root)**. Click **Save**.
3. After about 1 to 2 minutes, your app will be live at `https://YOUR-USERNAME.github.io/bible-notes-plus/`.
   Open it on your phone and install it (see section 4).

### Updating later
```bash
git add .
git commit -m "Describe what you changed"
git push
```
**Important:** when you change any app file, run `npm run build` and also raise `CACHE_VERSION` in `service-worker.js` (for example `bnp-v1.0.1`). Installed copies will then show an "Update now" prompt. User notes are kept, because they live in IndexedDB, not in the cache.

---

## 6. Project structure

```
index.html            App shell (CSP: scripts only from this site)
Start Bible Notes+.bat  Windows launcher (local server if Python exists, otherwise opens index.html)
package.json · tools/build.mjs   Build step for js/app.bundle.js + js/embedded-data.js
manifest.json         PWA manifest
service-worker.js     Offline cache (app shell only; never caches user data)
css/                  themes.css · style.css · editor.css · responsive.css
js/
  boot.js             Starts the app: ES modules on the web, js/app.bundle.js when opened from disk
  app.bundle.js       Generated: all modules in one file (for file://)
  embedded-data.js    Generated: translation list + verse-of-the-day data (fetch() is blocked on file://)
  app.js              Startup, routes, offline indicator, service-worker registration
  navigation.js       Hash router, sidebar (desktop) and bottom bar (mobile)
  database.js         IndexedDB wrapper (all user data)
  prefs.js            Themes, fonts, sizes, saved preferences
  i18n.js             English and Filipino interface text
  dashboard.js        Welcome, verse of the day, dashboard cards
  bible.js            Reader, verse actions, highlights, bookmarks, search, progress
  bible-downloads.js  Translation provider (offline / online / ESV API) and Downloads page
  bibleref.js / books.js   66-book metadata and reference parsing/validation
  notes.js / categories.js / editor.js / sanitize.js   Notes system and safe rich-text editor
  encryption.js / vault-ui.js   Confidential vault (AES-GCM, PBKDF2, recovery code, TOTP)
  ai.js / markdown.js  Gemini client, grounded prompts, reference checking, safe rendering
  plans.js · bookmarks.js · reminders.js · backup.js · settings.js · accessibility.js
data/
  bible-metadata.json  Books, chapters and verse counts
  daily-verses.json    Verse-of-the-day list (text taken from the public-domain sources)
  bibles/index.json    Translation catalog
  bibles/{web,kjv,asv,tl1905}/NN.js     One file per book (BNP_BOOK(...) scripts, loaded on demand)
assets/icons · assets/fonts (SIL OFL)
tests/                 Automated browser tests (Playwright)
```

## 7. Security and privacy notes

- **Confidential notes** are encrypted with AES-256-GCM using a random data key. That key is wrapped by a key derived from your PIN or password (PBKDF2-SHA-256, 600,000 iterations, random salt) and, separately, by your recovery code. The PIN, password and keys are never stored in plaintext.
- Note **dates, flags and category** are not encrypted, so the app can sort and show the calendar.
- A 6-digit PIN is convenient but weaker than a password against someone who copies the browser's data files. Choose a **password** (or PIN + password) for stronger protection.
- The **authenticator app** (TOTP) is only an extra check when unlocking. It does not encrypt anything and cannot recover data.
- If you lose **both** your PIN/password **and** your recovery code, your confidential notes **cannot be recovered**.
- **API keys** (Gemini, ESV) are stored unencrypted in this browser's IndexedDB. Remove them before handing the device to someone else.
- Notes are sent to Gemini **only** when you choose an AI tool on a note and press Send. Confidential notes need an extra confirmation.
- All data is stored only on this device. **Nothing is backed up to the cloud**, so export backups regularly (Settings → Storage & backup).
- Pasted and stored HTML is sanitized, and a Content-Security-Policy blocks inline scripts.

## 8. Bible text sources and licences

| Translation | Licence | Source |
|---|---|---|
| ESV | © Crossway, read through the ESV API (non-commercial; max. 500 verses stored) | api.esv.org |
| World English Bible (WEB) | Public domain | github.com/TehShrike/world-english-bible (eBible.org text) |
| King James Version (1769) | Public domain (Crown rights apply in the UK) | github.com/scrollmapper/bible_databases |
| American Standard Version (1901) | Public domain | github.com/scrollmapper/bible_databases |
| Ang Biblia (1905) | Public domain | github.com/scrollmapper/bible_databases |

NIV, NKJV, NLT, NASB and Magandang Balita Biblia are listed in the app as **not available**, with the reason (copyright or licence).

## 9. Testing

Automated end-to-end tests (Playwright + Chrome) live in `tests/`:

```bash
cd tests
npm install
npx playwright install chromium
# in another terminal, serve the app on port 8765:  python -m http.server 8765
npm test        # t6 also tests opening index.html straight from disk (file://)
```

The test results at the time of writing are in `HANDOFF.md`.
Gemini and ESV calls are tested against **local mock servers** that follow the documented request and response formats. A real key is needed to confirm the live services from your own browser.

## 10. Known limitations

- Reminders rely on the browser. They are reliable only while the app is open or was recently used, and may be delayed or missing on some phones when the app is closed.
- The Filipino/Tagalog interface covers the main screens. Some longer help texts are still in English.
- PDF export uses the browser's **Print → Save as PDF**.
- The authenticator setup shows a setup key to type in (no QR code).
- The rich-text editor uses the browser's built-in editing commands (`execCommand`). This is widely supported, but older or unusual browsers may behave slightly differently.

---

## Developer & license

**Developed by Rey Miguel Querol**: BS Information Technology student at Bulacan State University – Bustos Campus. GitHub: [github.com/ReyMiguel](https://github.com/ReyMiguel)

© 2026 Rey Miguel Querol. **All rights reserved.** See [LICENSE](LICENSE). Public-domain Bible texts and the OFL fonts keep their own licenses.
