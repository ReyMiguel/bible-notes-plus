# HANDOFF — Bible Notes+

_Last updated: 2026-12-21 21:30 (Asia/Manila), v1.3.0_

## Objective
Build **Bible Notes+**, a complete, installable, offline-capable PWA, per the 21-section specification. It uses vanilla HTML/CSS/JS, IndexedDB, Web Crypto and Gemini, with no frameworks and no backend. Then help the user publish it to GitHub using the Git command line.

## Decisions (agreed with user)
- **ESV is the default translation.** Its licence forbids a full offline download (max. 500 verses stored), so the app uses the official **ESV API with each user's own key**, with an LRU cache capped at 500 verses. Without a key or internet, it falls back to WEB and shows a notice.
- **Offline downloadable translations** (public domain): **WEB, KJV, ASV, Ang Biblia 1905 (Tagalog)**. They are served from `data/bibles/<id>/NN.json` (one file per book) and stored in IndexedDB when downloaded.
- NIV, NKJV, NLT, NASB and MBB are listed as **not available**, with the licence reason.
- Gemini: **user-provided key** (stored only in the browser) plus an **optional proxy URL** for a secure backend. No key in the code.
- Hosting: **GitHub Pages**. The user chose the **Git command line** for uploading.
- Build pace: the user chose "build everything straight through".

## Assumptions
- Default Gemini model `gemini-3.5-flash` (listed as stable on Google's model page in Dec 2026). Users can load the real model list for their key via "Refresh model list".
- "Both" PIN + password means **both are required** to unlock.
- Default categories (Personal, Confidential, Bible Lessons) can be renamed and reordered but **not deleted** (Confidential is tied to encryption, Lessons to its own page).
- Under "No lock", notes are still AES-encrypted, with a non-extractable device key. Backups of such notes require a backup password.

## Assumptions (session 7)
- "Bible notes" in the share request means the existing **Bible Lessons** category.

## Session 7 — "Share → Bible Notes+" from other notes apps (v1.3.0)
User's request: when they tap Share in another notes app, Bible Notes+ should appear, import the note automatically, and ask whether it is Personal, Confidential, Bible notes (= the **Bible Lessons** category), or another/new category.
State checked first: the PC folder matched session 6; v1.2.0 was committed, pushed and tagged (`.git/refs/tags/v1.2.0`). **Whether the v1.2.0 APK build succeeded is unknown** (this session can't read GitHub Actions).
Done:
- **Android (APK):**
  - `native-android/ShareReceiverPlugin.java`, a Capacitor plugin inside the app (`ShareReceiver`). It handles ACTION_SEND and SEND_MULTIPLE: subject/title, text, HTML text, EXTRA_STREAM and ClipData files (max 20 files, 20 MB each, read as base64). It ignores launches from Recents, clears the activity intent so a share isn't imported twice, emits `shareReceived`, and exposes `getPending()`.
  - `tools/patch-android.mjs` runs as the `capacitor:sync:after` npm script (so **the workflow file is unchanged**). It copies the plugin, rewrites `MainActivity` to `registerPlugin(ShareReceiverPlugin.class)`, and adds the SEND/SEND_MULTIPLE intent filters (text/*, image/*, .docx, zip, json). It is idempotent.
- **Installed web app:** `manifest.json` `share_target` (multipart POST to `./share-target`). The service worker stores the share in the `bnp-share-inbox` cache and redirects to `./?shared=<id>#/home`. The page reads it, then empties the cache and cleans the URL.
- `js/share-receive.js` (started from app.js):
  - Turns the share into notes. Title comes from the subject or the first line; the repeated title line is dropped; ☐/☑/[ ]/[x] lines become checklists; links are clickable; pictures are embedded; files go through `importer.parseFiles`; all HTML is sanitized.
  - Dialog "Save shared note": editable title, preview, one-tap tiles for Personal / Confidential (asks for the vault, encrypts) / Bible Lessons / other categories / **New category…**.
  - Then opens the note (or the category's list when there are several notes). Several shares are queued.
- Small changes:
  - `categories.editCategoryDialog` now returns the category (still truthy).
  - `importer.importNotes` returns `ids`; `textToHtml` and `imageToDataUrl` are exported.
  - The Import dialog has a "Share from another app" tip.
  - 21 new text keys in EN + TL; CSS added.
  - v1.3.0 (APP_VERSION, package.json, SW cache `bnp-v1.3.0`); bundle rebuilt.
- Verified here:
  - The patch ran through the real `npx cap add android` + `cap sync` (Capacitor 9.2, Node 24). The manifest is valid XML and the patch is applied once.
  - The plugin and MainActivity compile with javac 21 against stand-in classes that copy the real Capacitor 9 signatures (from its source) and the Android SDK signatures. Only deprecation warnings (needed for Android 8); no `-Werror` in the project.
  - New `tests/t10-share.mjs`: 38/38 (simulated native bridge + a real POST through the real service worker). Regression t1–t9: 248/248. **Total 286/286.**
- **NOT verified:**
  - The real Gradle build: the real android.jar couldn't be downloaded here (Maven blocked), so the first real compile is on GitHub.
  - A real phone: whether each app (Keep, Xiaomi Notes, Samsung Notes) sends title/text the way the code expects.
  - Web Share Target on a real installed PWA.

## Session 6 — Import notes from other apps (v1.2.0)
User's request: "there should be an import feature where the user can import the notes from other notes app". Choices: Google Keep, plain text / Markdown / Word, and other apps (Notion, Obsidian, Simplenote, HTML). The user chooses the category each time.
Done:
- New `js/importer.js` (runs fully on the device, nothing uploaded):
  - A small ZIP reader (stored + deflate through the browser's `DecompressionStream('deflate-raw')`) that also opens zips inside zips (Notion).
  - Converters:
    - **Google Keep Takeout** `.json`: title, text, checklists → app checklists, pinned, archived, labels, links, photos embedded as JPEG; trashed notes skipped; the duplicate `.html` copies and `Labels.txt` are ignored.
    - **Simplenote** `notes.json`: first line becomes the title, tags, pinned, dates.
    - **Word `.docx`**: Title/Heading styles, bold/italic/underline/strike, bullet lists, tables, created date.
    - **Markdown** (Obsidian frontmatter title/created; Notion: the 32-character id is removed from the name; `- [ ]` tasks → checklist).
    - **HTML** (Notion/Keep pages; relative images embedded).
    - **.txt**.
  - All HTML goes through `sanitizeHTML`.
  - Duplicate detection: an FNV fingerprint stored as `importKey` on non-confidential notes only.
  - Limits: 500 MB, 5,000 notes, no ZIP64.
- UI:
  - "Import notes" button on My Notes, plus a card in Settings → Storage & backup.
  - Dialog with per-app how-to steps.
  - Preview with checkboxes, Select all / Clear, category picker (Confidential asks for the vault first and encrypts), "Keep the original dates", "Skip notes I already imported", "Include archived notes", and a list of skipped files with reasons.
- `notes.saveNote(note, { keepUpdatedAt })` now keeps the original edit date for imports and stores `importKey`. The calendar `day` comes from the original created date.
- 40 new text keys in EN + TL. CSS in style.css. `js/importer.js` added to the service-worker shell; cache `bnp-v1.2.0`; APP_VERSION/package.json 1.2.0; bundle rebuilt.
- Tests: new `tests/t9-import.mjs` with sample exports in `tests/fixtures/import/` (Keep Takeout zip, Notion zip-in-zip, Simplenote, Word, txt, md, malicious HTML, backup, mp3). Result: 67/67, over http and file://. Regression t1–t8: 181/181. **Total 248/248.**
- **NOT verified:** real exports from the user's actual apps (the fixtures follow the documented formats, but real Takeout files can differ); importing on the real Android APK (the file picker in the Capacitor WebView should work but was not tested on a phone); Xiaomi Notes has no export format of its own, so the user must share each note as text.

## Session 5 — Android APK via GitHub Actions (v1.1.0)
User's choices: GitHub only (no Play Store, no PWABuilder); a proper signing key (installs Java once); add Android add-ons so backups, sharing, Print/PDF and reminders work in the APK.
Done:
- Capacitor 9.2 wrapper: `capacitor.config.json` (appId `io.github.reymiguel.biblenotes`), `tools/prepare-www.mjs` (`npm run www` → www/), `resources/` (icon, adaptive icon, splash, light/dark, status-bar icon `ic_stat_bible`). `android/` and `www/` are generated in CI and git-ignored. Keystores are git-ignored too.
- `.github/workflows/android-release.yml`: on tag `v*` or manual run, it uses Node 24 + JDK 21 + Android SDK, runs `cap add android`, generates the icons, sets versionCode = MA*10000+MI*100+PA from the tag, `cap sync`, `gradlew assembleRelease`, then zipalign + apksigner with secrets, an artifact, and `gh release create`/upload. It fails early with a clear message if secrets are missing.
- `js/native.js` (uses `Capacitor.nativePromise`, no npm import): saveFile → Filesystem (CACHE) + Share sheet; shareNative; reminders as weekly LocalNotifications (`on: {weekday 1=Sun, hour, minute}`, `isExactNotification:false` so no exact-alarm settings screen); notification tap → navigate. Wired into utils.downloadFile/shareText, notes.printDocument (shares a styled HTML file), vault-ui printText, reminders (async permission, sync on change/import/start), app.js (no SW in the APK), bible-downloads (book files are local in the APK → readable offline).
- Guide: `docs/ANDROID.md` (winget Temurin JDK + GitHub CLI, keytool, `gh secret set` ×4, tag → release, test builds, troubleshooting, installing). README/SETUP updated.
- Verified here: npm install, `cap add android`, `capacitor-assets generate` (74 images), version stamping, `cap sync` (3 plugins found), keytool command + base64 round-trip (with CRLF). New `tests/t8-native.mjs` 16/16 with a simulated native bridge. Regression t1–t7: 165/165. **Total 181/181.**
- **NOT verified:** the actual Gradle compile/sign/release on GitHub (this workspace can't reach Google's Android SDK/Maven). The first real run will be on GitHub. Also unverified on a real phone: notifications, the share sheet, the WebView behaviour of Gemini/ESV requests from https://localhost, and `target=_blank` links.

## Session 4 — README restructure
User asked for a typical portfolio README: what it is (description, screenshots, live link), features, tech used, short how-to-run, developer and license.
- `README.md` rewritten in that format. The live link is "coming soon"; replace it with the GitHub Pages URL after publishing.
- Tutorials moved, not deleted: `docs/SETUP.md` (run on PC, ESV/Gemini keys, proxy, PWA install, project structure, security notes, Bible sources, testing, known limitations) and `docs/PUBLISHING.md` (Git CLI + GitHub Pages guide).
- New screenshots in `docs/screenshots/` (dashboard, bible-reader, note-editor, ai-assistant, mobile-home, mobile-bible) taken from the real app with sample notes.
- Open question for the user: should `HANDOFF.md` and `docs/PUBLISHING.md` stay in the public repo? Both are currently included.

## Session 3 — Developer attribution (v1.0.2)
User request: show "Rey Miguel Querol" as the developer with an About-the-developer description, to discourage copying.
User's answers: bio = BS Information Technology student, Bulacan State University – Bustos Campus, studying infrastructure systems and development; made the app for his grandma to ease her tasks. Links = GitHub github.com/ReyMiguel, Facebook "Rey Miguel Querol" (name only, no URL given). License = **All rights reserved**. Placement = **About page** + **small footer in sidebar/menu** (splash not chosen).
Done:
- `js/developer.js` (name, links, year). Settings → About has a developer card (initials avatar, bio, links) and a copyright line. The sidebar footer and the mobile "More" menu show "Developed by Rey Miguel Querol". EN + TL text. `<meta name="author">` added.
- `LICENSE`: all rights reserved, with third-party content (public-domain Bibles, ESV via API, OFL fonts) excluded. Short Developer & license section at the end of README.
- Bug fix found while testing: pop-ups with no buttons, the Bible page, the verse-of-the-day card and reminder settings could print a stray "null" (native `append()` with a null argument). Fixed in utils.modal(), bible.js, dashboard.js, reminders.js. New t7 check scans 17 pages for stray null/undefined text.
- Version 1.0.2 (APP_VERSION, SW cache `bnp-v1.0.2`, package.json). Bundle rebuilt.
- Tests: t1–t6 still pass (153) + new `tests/t7-dev.mjs` 12/12 (http + file://) = **165/165**.
- Note for the user: copyright protects the code, design and text, not the general idea of a Bible notes app.

## Session 2 — PC compatibility (v1.0.1)
Problem reported: double-clicking index.html on Windows showed only the splash (icon + title).
Cause (reproduced): browsers block ES modules and fetch() for pages opened from disk (file://).
Fix:
- `js/boot.js` starts **js/app.js (modules)** on http(s), or **js/app.bundle.js** (esbuild bundle) on file://. It also has a 12 s watchdog that replaces a stuck splash with help text and a Reload button. `app.js` catches startup errors and shows them.
- Bible book files changed from `NN.json` to `NN.js` (`BNP_BOOK(trans,b,data)`), loaded with `<script>` tags, so they work on file:// and http.
- `js/embedded-data.js` holds the translation catalog and verse-of-the-day data (no fetch needed).
- The service worker is only registered on http(s). SW cache version bumped to `bnp-v1.0.1`; the bible-file rule is now `.js`.
- Added `Start Bible Notes+.bat` (Python server → localhost:8080 if available, otherwise opens index.html), `package.json` + `tools/build.mjs` (`npm run build`).
- Wider content area on screens ≥1600 px; clearer ESV-key notice on the dashboard.
- New test suite `tests/t6-pc-file.mjs` (16 checks): file:// startup, Bible, keyboard chapter navigation, note persistence after reopening, translation download, Web Crypto/vault, layouts at 1920×1080, 1366×768, 1280×720, 1024×768 with no horizontal scrolling.
- **The user must delete the old `data\bibles\*\*.json` files** from the D: folder (replaced by `.js`). See the command below.

## Completed (verified by automated browser tests — 153/153 checks passing: 137 + 16 in t6)
| Suite | Checks | Covers |
|---|---|---|
| tests/t1-bible.mjs | 26/26 | 39 OT + 27 NT books in the dropdowns, testament/book/chapter navigation, WEB/KJV/Tagalog text, prev/next, verse selection, highlight, bookmark, copy, reference search (incl. "Juan 3:16"), mark as read, full WEB download (66 books in IndexedDB), KJV cancel and resume, offline reading, offline word search, offline indicator, delete translation |
| tests/t2-notes.mjs | 30/30 | create/edit, autosave indicator, bold, heading, lists, checklist, table, divider, Bible verse insertion with reference + translation, paste sanitization (no script/onerror/javascript:), undo, per-note appearance, persistence after reload, pin/favorite/duplicate, trash/restore, archive, search, custom category create/rename/reorder/delete, lessons, Print/PDF, calendar, dashboard |
| tests/t3-security.mjs | 22/22 | setup wizard, PIN rules, recovery code (format, download, forced confirmation), **no plaintext in IndexedDB**, PIN not stored, manual lock, wrong PIN rejected, unlock, auto-lock, wrong/right recovery code, new password after recovery, old code revoked, RFC 6238 TOTP vectors, TOTP required when enabled, lockout after repeated failures |
| tests/t4-ai.mjs | 23/23 | (mock Gemini/ESV servers) key sent in header, exact passage text sent as SOURCE TEXT, Bible-centered system prompt, sermon structure, streaming render, valid refs linked, invalid ref (John 3:99) flagged, section regenerate, follow-ups with history, save to Lessons (editable), conversation history, bad-key error + retry, offline blocks requests, note → AI only after explicit Send, ESV parsing, **ESV cache ≤ 500 verses**, cached chapter served without an API call |
| tests/t5-backup-pwa.mjs | 36/36 | encrypted backup (no plaintext), versioned JSON, invalid/newer backups rejected, wrong backup password rejected, preview, merge keeps existing data, confidential notes restored and opened with the original PIN on a "new device", duplicate detection, replace-all confirmation, service worker active, manifest, **offline reload** (dashboard, daily verse, notes, new note), no Bible/user data in the SW cache, plans (start/complete/pause/resume/custom), reminders fire once, themes persist, Tagalog UI, 160% interface size, no horizontal overflow on mobile |

Bible data was checked at conversion time: 66 books and 31,102 verses for KJV, ASV and Ang Biblia, 31,103 for WEB.

## Not verified (needs a real key / device)
- **Live Gemini API**: tested only against a mock that follows the documented `streamGenerateContent?alt=sse` format. The user should test with a real key.
- **Live ESV API, including whether api.esv.org allows browser (CORS) requests.** If "Save & test" fails with a network error, the browser may be blocking the request. In that case, ESV would need the proxy approach.
- Real installation on Android/iPhone, and notification delivery when the app is closed.
- On a real Windows PC: double-click behaviour was tested in headless Chrome (Linux) with file:// URLs, not on Windows itself. Edge and Chrome share the same engine. Firefox treats file:// pages more strictly and was not tested.
- Gemini/ESV requests from a file:// page (origin "null"): not tested live. If they fail there, use `Start Bible Notes+.bat` or the GitHub Pages link.
- Screen-reader walkthrough (labels and roles are in place; no NVDA/TalkBack session was run).

## Files
Everything is in the project folder: `index.html`, `manifest.json`, `service-worker.js`, `css/*` (4), `js/*` (25 modules), `data/` (metadata, daily verses, 4 translations × 66 books), `assets/` (icons, OFL fonts), `tests/` (5 suites + package.json), `README.md`, `HANDOFF.md`, `.gitignore`, `.nojekyll`.

## Unfinished / possible next steps
1. User: test with real **ESV** and **Gemini** keys (Settings → Bible / AI → Save & test).
2. User: push to GitHub and enable Pages (README §5), then install on the Xiaomi phone.
3. Optional: QR code for authenticator setup; fuller Tagalog translation of the help texts; more reading-plan templates.

## Exact next action (after session 7)
1. Check that the v1.2.0 APK built: `gh run list --workflow "Build Android APK" --limit 3`.
2. `git add .`, `git commit -m "Share notes from other apps into Bible Notes+ (v1.3.0)"`, `git push`.
3. `git tag v1.3.0`, `git push origin v1.3.0`, `gh run watch`. If it fails, run `gh run view --log-failed` and send the output to Claude (most likely spot: ShareReceiverPlugin.java).
4. Install the v1.3.0 APK, then in Google Keep / Xiaomi Notes tap Share → Bible Notes+ and try Personal, Confidential and New category.

## Exact next action (after session 6)
1. Finish the push from session 5 if it isn't done (`git pull --rebase`, `git push`).
2. Commit the import feature: `git add .`, `git commit -m "Add import notes from other apps (v1.2.0)"`, `git push`.
3. Release the APK: `git tag v1.2.0`, `git push origin v1.2.0`, `gh run watch`. If it fails, run `gh run view --log-failed` and send the output to Claude.
4. Try a real Google Keep Takeout zip on the PC and on the phone.

## Exact next action (after session 5)
1. Push the project to GitHub (docs/PUBLISHING.md).
2. One-time Android setup (docs/ANDROID.md steps 1–3).
3. `git tag v1.1.0` and `git push origin v1.1.0`, then `gh run watch`. If it fails: `gh run view --log-failed` and send the log to Claude.

## Exact next action (after session 2)
1. Delete the old book files: in PowerShell, `cd "D:\Projects for Portfolio\Bible Notes+"; Remove-Item data\bibles\*\*.json`
2. Double-click `index.html` (or `Start Bible Notes+.bat`) and confirm the dashboard appears.

## Previous next action
Open a terminal in `D:\Projects for Portfolio\Bible Notes+` and run `python -m http.server 8080`, then open http://localhost:8080 and add the ESV and Gemini keys. After that, follow README §5 to push to GitHub.

## Commands
```bash
# run locally
python -m http.server 8080
# tests (from tests/): npm install && npx playwright install chromium && npm test   (app served on :8765)
# publish
git init && git add . && git commit -m "Bible Notes+ v1.0.0" && git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/bible-notes-plus.git && git push -u origin main
```
