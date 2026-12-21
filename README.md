# Bible Notes+

**A peaceful, easy-to-use Bible app for reading Scripture, keeping personal and confidential notes, preparing Bible lessons, and studying with a Bible-centered AI assistant. It works offline on phone and PC.**

Bible Notes+ was made with senior citizens in mind: large readable text, clear labels on every button, and simple navigation. It also offers enough tools and customization for pastors, teachers and everyday Bible readers. No account is needed, and everything stays on your own device.

🔗 **Live app:** _coming soon on GitHub Pages_

![Bible Notes+ dashboard on a PC](docs/screenshots/dashboard.png)

| Bible reader | Bible lesson editor |
|---|---|
| ![Reading John 3 with highlighted verses and the verse action menu](docs/screenshots/bible-reader.png) | ![Editing a Bible lesson with an inserted Bible verse](docs/screenshots/note-editor.png) |

| AI Bible assistant | On a phone |
|---|---|
| ![AI assistant with suggested prompts](docs/screenshots/ai-assistant.png) | ![Mobile dashboard](docs/screenshots/mobile-home.png) ![Mobile Bible reader](docs/screenshots/mobile-bible.png) |

---

## Features

- **Holy Bible:** all 66 books, with Testament → Book → Chapter navigation. Highlight verses in 6 colors, bookmark, favorite, copy and share them, or write a note on any verse. Includes reference and word search, reading history and progress tracking.
- **Bible translations:** the ESV (read online through its official API), plus WEB, KJV, ASV and the Tagalog *Ang Biblia (1905)*, which can all be downloaded for offline reading.
- **Daily verse:** a new verse every day with a short reflection, plus a greeting that changes with the time of day.
- **Notes and Bible lessons:** a rich-text editor (headings, lists, checklists, tables, images, colors, inserted Bible verses) with autosave, custom categories, pin, favorite, archive, trash, search, a notes calendar, and Print/PDF.
- **Confidential notes:** real AES-256 encryption with a PIN and/or password, a recovery code, auto-lock, and an optional authenticator app.
- **AI Bible assistant (Google Gemini):** answers questions, explains passages, and writes devotionals, Bible studies and full sermons. Answers are grounded in the actual Bible text, and every reference is checked to make sure it exists.
- **Reading plans:** ready-made plans (Bible in a year, Gospels in 30 days, and more) or your own custom plan.
- **Personalization:** six themes, adjustable fonts and sizes, English or Filipino interface, and reminders.
- **Import from other apps:** bring in notes from Google Keep, Word, Notion, Obsidian, Simplenote, or any text, Markdown or HTML file. Checklists, pins and original dates are kept.
- **Share from other apps:** in Google Keep, Xiaomi Notes or any app, tap **Share → Bible Notes+**. The app asks whether the note is Personal, Confidential, a Bible Lesson, or goes in another or new category, then saves it.
- **Backup and restore:** move all your notes to another device, with an optional password-protected backup.
- **Works everywhere:** Android app (APK), installable web app on Android and Windows, or just a browser. It also works offline.

## Tech used

| | |
|---|---|
| **Frontend** | HTML5, CSS3, vanilla JavaScript (ES modules, no frameworks) |
| **Storage** | IndexedDB (notes, settings, downloaded Bibles) |
| **Security** | Web Crypto API: AES-GCM encryption, PBKDF2 key derivation, TOTP |
| **AI** | Google Gemini API (streaming) |
| **Bible text** | ESV API (Crossway) and public-domain translations |
| **App** | Progressive Web App: Service Worker, Web App Manifest |
| **Android app** | Capacitor (Filesystem, Share, Local Notifications), built and signed by GitHub Actions |
| **Tooling** | esbuild (bundle for opening from disk), Playwright (automated browser tests) |

## How to run it

- **On a PC:** double-click `index.html` (Chrome or Edge), or `Start Bible Notes+.bat`.
- **Android app:** download the latest `.apk` from this repository's **Releases** page and install it (Android 8.0+). It works fully offline.
- **Online:** open the live app link above. On Android, you can also choose **⋮ → Install app** in Chrome.
- **Optional:** add a free ESV API key and Gemini API key in **Settings** to turn on the ESV and the AI assistant.

Full setup, configuration and testing instructions are in [docs/SETUP.md](docs/SETUP.md). How the APK is built and released: [docs/ANDROID.md](docs/ANDROID.md).

---

## Developer

**Rey Miguel Querol**  
BS Information Technology student at Bulacan State University – Bustos Campus, studying infrastructure systems and development.
I made Bible Notes+ for my grandma, to make her tasks easier.

GitHub: [github.com/ReyMiguel](https://github.com/ReyMiguel) · Facebook: Rey Miguel Querol

## License

© 2026 Rey Miguel Querol. **All rights reserved.** See [LICENSE](LICENSE).
Public-domain Bible texts, the ESV (© Crossway) and the included fonts (SIL Open Font License) keep their own licenses.
