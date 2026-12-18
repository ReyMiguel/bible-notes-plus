# Publishing Bible Notes+ to GitHub Pages

Step-by-step guide (Windows, Git command line).

## Upload to GitHub and publish (Git command line, Windows)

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
   Open it on your phone and install it (see [SETUP.md](SETUP.md), "Install as an app").

### Updating later
```bash
git add .
git commit -m "Describe what you changed"
git push
```
**Important:** when you change any app file, run `npm run build` and also raise `CACHE_VERSION` in `service-worker.js` (for example `bnp-v1.0.1`). Installed copies will then show an "Update now" prompt. User notes are kept, because they live in IndexedDB, not in the cache.
