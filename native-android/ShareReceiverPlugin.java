package io.github.reymiguel.biblenotes;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Parcelable;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Receives notes that other apps send to Bible Notes+ through Android's Share menu
 * (ACTION_SEND / ACTION_SEND_MULTIPLE). The shared text, subject and files are kept until the
 * web app asks for them with getPending(); a "shareReceived" event tells a running app to ask.
 * Copied into the generated Android project by tools/patch-android.mjs.
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {
    private static final long MAX_FILE_BYTES = 20L * 1024 * 1024;
    private static final int MAX_FILES = 20;
    private JSObject pending = null;

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        // Opened again from the Recents screen: the share was already handled.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        try {
            pending = readShare(intent);
        } catch (Exception e) {
            JSObject err = new JSObject();
            err.put("error", String.valueOf(e.getMessage()));
            pending = err;
        }
        // Don't import the same share twice if the activity is recreated.
        Intent blank = new Intent(Intent.ACTION_MAIN);
        blank.addCategory(Intent.CATEGORY_LAUNCHER);
        getActivity().setIntent(blank);
        notifyListeners("shareReceived", new JSObject());
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject out = new JSObject();
        if (pending != null) {
            out.put("share", pending);
            pending = null;
        }
        call.resolve(out);
    }

    private JSObject readShare(Intent intent) throws Exception {
        JSObject share = new JSObject();
        share.put("type", intent.getType() == null ? "" : intent.getType());
        CharSequence subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        if (subject == null) subject = intent.getCharSequenceExtra(Intent.EXTRA_TITLE);
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String html = intent.getStringExtra(Intent.EXTRA_HTML_TEXT);
        if (subject != null) share.put("title", subject.toString());
        if (text != null) share.put("text", text.toString());
        if (html != null) share.put("html", html);

        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Parcelable> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) for (Parcelable p : list) if (p instanceof Uri) uris.add((Uri) p);
        } else {
            Parcelable p = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (p instanceof Uri) uris.add((Uri) p);
        }
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                ClipData.Item item = clip.getItemAt(i);
                if (item.getUri() != null && !uris.contains(item.getUri())) uris.add(item.getUri());
                if (text == null && item.getText() != null) {
                    text = item.getText();
                    share.put("text", text.toString());
                }
            }
        }

        JSArray files = new JSArray();
        JSArray skipped = new JSArray();
        ContentResolver cr = getContext().getContentResolver();
        for (Uri uri : uris) {
            if (files.length() >= MAX_FILES) { skipped.put(nameOf(cr, uri) + ": too many files"); continue; }
            String name = nameOf(cr, uri);
            try {
                byte[] bytes = readAll(cr, uri);
                if (bytes == null) { skipped.put(name + ": larger than 20 MB"); continue; }
                JSObject f = new JSObject();
                f.put("name", name);
                String mime = cr.getType(uri);
                f.put("mime", mime == null ? "" : mime);
                f.put("size", bytes.length);
                f.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                files.put(f);
            } catch (Exception e) {
                skipped.put(name + ": " + e.getMessage());
            }
        }
        share.put("files", files);
        share.put("skipped", skipped);
        return share;
    }

    private static String nameOf(ContentResolver cr, Uri uri) {
        String name = null;
        Cursor c = null;
        try {
            c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) name = c.getString(i);
            }
        } catch (Exception ignored) {
            // some apps don't support queries; fall back to the last path segment
        } finally {
            if (c != null) c.close();
        }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        return name == null || name.isEmpty() ? "shared-file" : name;
    }

    /** Reads the whole file, or returns null when it is larger than MAX_FILE_BYTES. */
    private static byte[] readAll(ContentResolver cr, Uri uri) throws Exception {
        InputStream in = cr.openInputStream(uri);
        if (in == null) throw new Exception("could not open the file");
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            long total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_FILE_BYTES) return null;
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } finally {
            in.close();
        }
    }
}
