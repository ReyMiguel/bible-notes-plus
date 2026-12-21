# Bible Notes+ — Setup & developer guide

Everything needed to run, configure, build and test Bible Notes+. For an overview of the project, see the [README](../README.md).

## 1. Run it on your PC (Windows)

You can open it three ways:

| How | What you get |
|---|---|
| **Double-click `index.html`** | Opens in Chrome or Edge straight from the folder. Everything works: Bible, downloads, notes, encryption, AI, backups. |
| **Double-click `Start Bible Notes+.bat`** | If Python is installed, starts a small local server at http://localhost:8080 and opens it. This adds **install as a desktop app** (Chrome/Edge address bar → Install) and the offline app cache. Without Python, it just opens `index.html`. |
| **Use the GitHub Pages link** ([PUBLISHING.md](PUBLISHING.md)) | The same app online, installable on PC and phone. |

Things to know when opening it straight from the folder:
- Notes are saved in the browser's storage for files on this PC. The website version (GitHub Pages or localhost) keeps its notes **separately**. To move notes between them, use **Settings → Storage & backup → Export / Restore**.
- "Check for updates" in Bible Downloads needs the website version. The built-in translation list still works.
- The AI and the ESV still need internet. The live services weren't tested from a disk-opened page (see `HANDOFF.md` in the project folder).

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

## 5. Project structure

```
index.html            App shell (CSP: scripts only from this site)
capacitor.config.json · resources/ · .github/workflows/android-release.yml   Android app (see ANDROID.md)
native-android/ · tools/patch-android.mjs   Android "Share → Bible Notes+" receiver, added after each cap sync
Start Bible Notes+.bat  Windows launcher (local server if Python exists, otherwise opens index.html)
package.json · tools/build.mjs   Build step for js/app.bundle.js + js/embedded-data.js
manifest.json         PWA manifest
service-worker.js     Offline cache (app shell only; never caches user data)
css/                  themes.css · style.css · editor.css · responsive.css
js/
  boot.js             Starts the app: ES modules on the web, js/app.bundle.js when opened from disk
  app.bundle.js       Generated: all modules in one file (for file://)
  embedded-data.js    Generated: translation list + verse-of-the-day data (fetch() is blocked on file://)
  native.js           Android app bridge (file saving/sharing, notifications); does nothing in the browser
  importer.js         Import notes from Google Keep, Word, Notion, Obsidian, Simplenote, text/Markdown/HTML
  share-receive.js    "Share → Bible Notes+" from other apps: asks for the category, then saves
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

## 6. Security and privacy notes

- **Confidential notes** are encrypted with AES-256-GCM using a random data key. That key is wrapped by a key derived from your PIN or password (PBKDF2-SHA-256, 600,000 iterations, random salt) and, separately, by your recovery code. The PIN, password and keys are never stored in plaintext.
- Note **dates, flags and category** are not encrypted, so the app can sort and show the calendar.
- A 6-digit PIN is convenient but weaker than a password against someone who copies the browser's data files. Choose a **password** (or PIN + password) for stronger protection.
- The **authenticator app** (TOTP) is only an extra check when unlocking. It does not encrypt anything and cannot recover data.
- If you lose **both** your PIN/password **and** your recovery code, your confidential notes **cannot be recovered**.
- **API keys** (Gemini, ESV) are stored unencrypted in this browser's IndexedDB. Remove them before handing the device to someone else.
- Notes are sent to Gemini **only** when you choose an AI tool on a note and press Send. Confidential notes need an extra confirmation.
- All data is stored only on this device. **Nothing is backed up to the cloud**, so export backups regularly (Settings → Storage & backup).
- Pasted and stored HTML is sanitized, and a Content-Security-Policy blocks inline scripts.

## 7. Bible text sources and licences

| Translation | Licence | Source |
|---|---|---|
| ESV | © Crossway, read through the ESV API (non-commercial; max. 500 verses stored) | api.esv.org |
| World English Bible (WEB) | Public domain | github.com/TehShrike/world-english-bible (eBible.org text) |
| King James Version (1769) | Public domain (Crown rights apply in the UK) | github.com/scrollmapper/bible_databases |
| American Standard Version (1901) | Public domain | github.com/scrollmapper/bible_databases |
| Ang Biblia (1905) | Public domain | github.com/scrollmapper/bible_databases |

NIV, NKJV, NLT, NASB and Magandang Balita Biblia are listed in the app as **not available**, with the reason (copyright or licence).

## 8. Testing

Automated end-to-end tests (Playwright + Chrome) live in `tests/`:

```bash
cd tests
npm install
npx playwright install chromium
# in another terminal, serve the app on port 8765:  python -m http.server 8765
npm test        # t10: sharing notes from other apps (Android + installed web app); t9: importing notes from other apps (sample exports in tests/fixtures/import); t6: opening index.html from disk (file://); t8: Android app behaviour with a simulated native bridge
```

The test results at the time of writing are in `HANDOFF.md` in the project folder.
Gemini and ESV calls are tested against **local mock servers** that follow the documented request and response formats. A real key is needed to confirm the live services from your own browser.

## 9. Known limitations

- Reminders rely on the browser. They are reliable only while the app is open or was recently used, and may be delayed or missing on some phones when the app is closed.
- The Filipino/Tagalog interface covers the main screens. Some longer help texts are still in English.
- Importing: `.zip` files over 4 GB (ZIP64) aren't supported; export fewer notes at a time. Xiaomi Notes and Samsung Notes have no full export, so share each note as text or Word. Old `.doc` files must be saved as `.docx` first.
- PDF export uses the browser's **Print → Save as PDF**.
- The authenticator setup shows a setup key to type in (no QR code).
- The rich-text editor uses the browser's built-in editing commands (`execCommand`). This is widely supported, but older or unusual browsers may behave slightly differently.
