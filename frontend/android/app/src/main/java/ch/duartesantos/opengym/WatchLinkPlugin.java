package ch.duartesantos.opengym;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.View;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The link to the openGym watch app through Gadgetbridge's Intent API (lib/watch-bridge.js). Off
 * until the user turns it on. The watch's address and the secret stay on this phone: this file
 * is kept out of Android's backups.
 */
@CapacitorPlugin(name = "WatchLink")
public class WatchLinkPlugin extends Plugin {
    private static final String PREFS = "watch_link";
    private static WatchLinkPlugin instance;
    private static final List<BroadcastReceiver.PendingResult> held = new ArrayList<>();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private int awake;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false);
    }

    static String device(Context c) {
        return WatchLink.address(prefs(c).getString("device", ""));
    }

    static String secret(Context c) {
        return prefs(c).getString("secret", "");
    }

    /** Hands a message to the page. False when there is no page to hand it to. */
    static boolean deliver(String json, BroadcastReceiver.PendingResult result) {
        WatchLinkPlugin p = instance;
        if (p == null || !p.hasListeners("watch")) return false;
        synchronized (held) {
            held.add(result);
        }
        p.wakePage();
        p.notifyListeners("watch", new JSObject().put("json", json));
        return true;
    }

    /**
     * A page that has been hidden for some minutes, as on a locked phone, stops running, and the
     * message would wait for the phone to be opened. So it is told it is visible while it
     * answers, then told what is true again. Main thread only.
     */
    private void wakePage() {
        WebView page = getBridge().getWebView();
        if (page == null || (awake == 0 && page.getWindowVisibility() == View.VISIBLE)) return;
        if (awake++ == 0) page.dispatchWindowVisibilityChanged(View.VISIBLE);
        main.postDelayed(() -> {
            // The window's own visibility was never touched: the user may have opened the app.
            if (--awake == 0 && page.isAttachedToWindow()) {
                page.dispatchWindowVisibilityChanged(page.getWindowVisibility());
            }
        }, WatchLinkReceiver.HOLD_MS);
    }

    /** For a change made in the notification, which a sleeping page would not pass on. Main thread only. */
    static void wakeIfOn() {
        WatchLinkPlugin p = instance;
        if (p != null && enabled(p.getContext())) p.wakePage();
    }

    static void release(BroadcastReceiver.PendingResult result) {
        synchronized (held) {
            if (!held.remove(result)) return;
        }
        result.finish();
    }

    private static void releaseAll() {
        List<BroadcastReceiver.PendingResult> all;
        synchronized (held) {
            all = new ArrayList<>(held);
            held.clear();
        }
        for (BroadcastReceiver.PendingResult r : all) r.finish();
    }

    private JSObject state() {
        boolean installed = true;
        try {
            getContext().getPackageManager().getPackageInfo(WatchLink.GADGETBRIDGE, 0);
        } catch (PackageManager.NameNotFoundException e) {
            installed = false;
        }
        String device = device(getContext());
        return new JSObject().put("enabled", enabled(getContext()))
                .put("device", device == null ? "" : device).put("installed", installed);
    }

    @PluginMethod
    public void config(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        String given = call.getString("device", "");
        String device = WatchLink.address(given);
        if (device == null && (on || (given != null && !given.trim().isEmpty()))) {
            call.reject("bad address");
            return;
        }
        SharedPreferences.Editor e = prefs(getContext()).edit()
                .putBoolean("enabled", on).putString("device", device == null ? "" : device);
        if (secret(getContext()).isEmpty()) e.putString("secret", WatchLink.newSecret());
        e.apply();
        call.resolve(state());
    }

    @PluginMethod
    public void send(PluginCall call) {
        Context c = getContext();
        String device = device(c);
        try {
            if (!enabled(c) || device == null) {
                call.reject("off");
                return;
            }
            byte[] body = new JSONObject(call.getString("json", "")).put("k", secret(c))
                    .toString().getBytes(StandardCharsets.UTF_8);
            if (body.length > WatchLink.MAX_BYTES) {
                call.reject("too long");
                return;
            }
            // Gadgetbridge answers to the app that made replyTo, so it goes along every time: it
            // forgets us when it restarts.
            PendingIntent replyTo = PendingIntent.getBroadcast(
                    c, 0, new Intent(c, WatchLinkReceiver.class), PendingIntent.FLAG_IMMUTABLE);
            c.sendBroadcast(new Intent(WatchLink.ACTION_SEND).setPackage(WatchLink.GADGETBRIDGE)
                    .putExtra("device", device).putExtra("appId", WatchLink.APP_ID)
                    .putExtra("payload", Base64.encodeToString(body, Base64.NO_WRAP))
                    .putExtra("replyTo", replyTo));
            call.resolve();
        } catch (JSONException e) {
            call.reject("not json");
        } finally {
            releaseAll();
        }
    }
}
