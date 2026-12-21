# Building and releasing the Android app (APK) with GitHub

GitHub builds the APK for you on its own servers. Once the one-time setup below is done, releasing a new version is just two commands:

```powershell
git tag v1.1.0
git push origin v1.1.0
```

A few minutes later, the APK appears on your repository's **Releases** page, ready to download and install.

**How it works:** `.github/workflows/android-release.yml` packages the whole app, including all four offline Bibles, into an Android app with [Capacitor](https://capacitorjs.com). It then signs the app with *your* key and attaches it to a GitHub Release. The APK works offline and doesn't depend on any website.

---

## One-time setup (Windows, PowerShell)

Do these steps once. Open **PowerShell** (Start menu → type `PowerShell`).

### 1. Install Java and the GitHub CLI
```powershell
winget install EclipseAdoptium.Temurin.21.JDK
winget install GitHub.cli
```
Then **close PowerShell and open it again**, so the new commands are found. Check both are installed:
```powershell
keytool -help
gh --version
```

### 2. Create your signing key
The key proves that updates come from you. Keep it **outside** the project folder, so it's never uploaded to GitHub:
```powershell
cd $HOME\Documents
keytool -genkeypair -v -keystore bible-notes-plus.keystore -alias biblenotes -keyalg RSA -keysize 2048 -validity 10000
```
Answer the questions:
- **Keystore password:** choose a strong password and write it down.
- **First and last name:** `Rey Miguel Querol`
- **Organizational unit / organization:** for example `Bible Notes Plus`. Don't use the `+` sign: keytool rejects it.
- **City, province, country code:** for example `Bustos`, `Bulacan`, `PH`
- Type `yes` to confirm.

> ⚠️ **Back up `bible-notes-plus.keystore` and its password**, for example to Google Drive and a USB drive.
> If you lose either one, you can never update the app again. People would have to uninstall it, which deletes their notes, and install a new one.
> Never put this file in the project folder or send it to anyone.

### 3. Give the key to GitHub as private secrets
GitHub secrets are encrypted. Nobody, including visitors to your public repository, can read them.

First, sign in to GitHub from the command line (choose **GitHub.com → HTTPS → Login with a web browser**):
```powershell
gh auth login
```
Then run these commands **inside your project folder**, after you've pushed it to GitHub (see [PUBLISHING.md](PUBLISHING.md)):
```powershell
cd "D:\Projects for Portfolio\Bible Notes+"

[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Documents\bible-notes-plus.keystore")) | gh secret set ANDROID_KEYSTORE_BASE64
gh secret set ANDROID_KEY_ALIAS --body biblenotes
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_PASSWORD
```
The last two commands ask you to paste a value. Paste your keystore password for **both**, because the key password is the same as the keystore password. Check that all four were saved:
```powershell
gh secret list
```

### 4. Upload the workflow
If you haven't pushed the latest project files yet:
```powershell
git add .
git commit -m "Android app build"
git push
```

---

## Releasing a version

The version number comes from the tag, and each release must use a **higher** number than the last (`v1.1.0` → `v1.1.1` → `v1.2.0` …):
```powershell
git tag v1.1.0
git push origin v1.1.0
```
Watch the build. It takes about 5 to 10 minutes:
```powershell
gh run watch
```
Open the finished release in your browser:
```powershell
gh release view v1.1.0 --web
```

### Test build without making a release
```powershell
gh workflow run "Build Android APK"
gh run watch
gh run download
```
`gh run download` saves the APK into a folder in your current directory.

### If a build fails
```powershell
gh run list --workflow "Build Android APK"
gh run view --log-failed
```
To retry the same version after fixing something, delete the tag and push it again:
```powershell
git tag -d v1.1.0
git push origin :refs/tags/v1.1.0
git tag v1.1.0
git push origin v1.1.0
```

---

## Installing on a phone
1. On the phone, open your repository's **Releases** page and download `Bible-Notes-Plus-v1.1.0.apk`.
2. Open the downloaded file. When Android asks, allow **"Install unknown apps"** for your browser or file manager.
3. On Xiaomi phones, MIUI may run a security scan first, and you can then tap **Install** (sometimes "Install anyway").
4. **Updating:** install the newer APK over the old one. Notes are kept, because both are signed with the same key.

Requires **Android 8.0 or newer**.

## What's different in the Android app
| Feature | In the APK |
|---|---|
| Bibles | All four public-domain translations are inside the app and readable offline right away (no download needed). ESV still needs internet and a key. |
| Backups, recovery code, Print / PDF | Opens Android's share menu, where you can save to Files or Google Drive, or send by Messenger or Gmail. Print/PDF shares a formatted page you can open and print. |
| Reminders | Real Android notifications that arrive even when the app is closed. They may come a few minutes late, because Android groups alarms to save battery. |
| Notes | Stored on the phone, separate from the browser version. Use Settings → Storage & backup to move them. |
| Share from other apps | **Bible Notes+** appears in Android's Share menu. In Google Keep, Xiaomi Notes, Samsung Notes, Word, a browser or a gallery, tap **Share → Bible Notes+**, then pick **Personal**, **Confidential**, **Bible Lessons**, another category, or **New category…**. Text, checklists, links, pictures, Word files and Keep/Notion/Simplenote exports are accepted. |

## How the Share menu entry is added
`android/` is generated fresh on every build, so the Share menu is added after each `npx cap sync` by `tools/patch-android.mjs` (the `capacitor:sync:after` script in `package.json`). It:
1. copies `native-android/ShareReceiverPlugin.java` (receives the shared text/files) into the generated project,
2. registers it in `MainActivity.java`,
3. adds the "Share" intent filters (text, pictures, Word, .zip, .json) to `AndroidManifest.xml`.

The workflow file doesn't need any change for this. If a build fails in "Build release APK" with an error in `ShareReceiverPlugin.java`, send the log from `gh run view --log-failed`.

## Updating the app's code later
After changing files in `js/` or `data/`, run `npm run build` (see [SETUP.md](SETUP.md)), commit and push, then tag a new version.
