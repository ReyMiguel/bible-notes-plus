// Runs automatically after `npx cap sync` (package.json "capacitor:sync:after").
// Adds Bible Notes+ to Android's Share menu:
//   1. copies native-android/ShareReceiverPlugin.java into the generated project,
//   2. registers it in MainActivity,
//   3. adds "receive shared text / files" intent filters to AndroidManifest.xml.
// Safe to run more than once. Does nothing when android/ doesn't exist or for other platforms.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.env.CAPACITOR_PLATFORM_NAME;
if (platform && platform !== 'android') process.exit(0);

const ANDROID = path.join(ROOT, 'android', 'app', 'src', 'main');
if (!fs.existsSync(ANDROID)) { console.log('[patch-android] android/ not found — skipped'); process.exit(0); }

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
const pkg = config.appId;
const javaDir = path.join(ANDROID, 'java', ...pkg.split('.'));
if (!fs.existsSync(javaDir)) throw new Error(`[patch-android] Java folder not found: ${javaDir}`);

// 1. plugin source
const src = fs.readFileSync(path.join(ROOT, 'native-android', 'ShareReceiverPlugin.java'), 'utf8')
  .replace(/^package [\w.]+;/m, `package ${pkg};`);
fs.writeFileSync(path.join(javaDir, 'ShareReceiverPlugin.java'), src);

// 2. MainActivity registers the plugin before the bridge starts
const mainActivity = path.join(javaDir, 'MainActivity.java');
fs.writeFileSync(mainActivity, `package ${pkg};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);

// 3. intent filters on the main activity
const MIME = [
  'text/*',                                                                   // shared text, .txt, .md, .html
  'image/*',                                                                  // "share as picture" (e.g. Xiaomi Notes)
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  // Word .docx
  'application/zip', 'application/x-zip-compressed',                         // Keep Takeout, Notion, Simplenote
  'application/json',                                                         // Keep / Simplenote .json
];
const filter = (action) => `            <intent-filter android:label="@string/app_name">
                <action android:name="android.intent.action.${action}" />
                <category android:name="android.intent.category.DEFAULT" />
${MIME.map(m => `                <data android:mimeType="${m}" />`).join('\n')}
            </intent-filter>`;
const MARK_START = '<!-- bible-notes-plus:share-start -->', MARK_END = '<!-- bible-notes-plus:share-end -->';
const block = `            ${MARK_START}\n${filter('SEND')}\n${filter('SEND_MULTIPLE')}\n            ${MARK_END}\n`;

const manifestPath = path.join(ANDROID, 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
manifest = manifest.replace(new RegExp(`\\s*${MARK_START}[\\s\\S]*?${MARK_END}\\n?`), '\n');
const act = /<activity\b[^>]*android:name="\.?MainActivity"[^>]*>/.exec(manifest)
  || /<activity\b[^>]*android:name="[\w.]*\.MainActivity"[^>]*>/.exec(manifest);
if (!act) throw new Error('[patch-android] MainActivity not found in AndroidManifest.xml');
const close = manifest.indexOf('</activity>', act.index);
if (close < 0) throw new Error('[patch-android] </activity> not found');
manifest = manifest.slice(0, close).replace(/\s*$/, '\n') + block + '        ' + manifest.slice(close);
fs.writeFileSync(manifestPath, manifest);

console.log(`[patch-android] Share menu added (${MIME.length} types), plugin registered in ${path.relative(ROOT, mainActivity)}`);
