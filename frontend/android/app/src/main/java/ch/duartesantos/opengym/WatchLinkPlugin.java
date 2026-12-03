package ch.duartesantos.opengym;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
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
    private static final String CHANNEL_ID = "watch";
    private static final int NUDGE_ID = 43;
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

    /**
     * Hands a message to the page. False when there is no page to hand it to. Android hands this
     * receiver the next message only once this one's broadcast is finished: a page on screen needs
     * no time, and it goes at once; a page asleep keeps it until it says it has answered
     * (handled()), or at most WatchLinkReceiver.HOLD_MS. Holding it 4 s each time made every
     * message that came within 4 s of another wait for it.
     */
    static boolean deliver(String json, BroadcastReceiver.PendingResult result) {
        WatchLinkPlugin p = instance;
        if (p == null || !p.hasListeners("watch")) return false;
        boolean asleep = p.wakePage();
        if (asleep) {
            synchronized (held) {
                held.add(result);
            }
        }
        p.notifyListeners("watch", new JSObject().put("json", json));
        if (!asleep) result.finish();
        return true;
    }

    /** The page has answered what it was handed: the next message may come. */
    @PluginMethod
    public void handled(PluginCall call) {
        releaseAll();
        call.resolve();
    }

    /**
     * A page that has been hidden for some minutes, as on a locked phone, stops running, and the
     * message would wait for the phone to be opened. So it is told it is visible while it
     * answers, then told what is true again. Main thread only.
     */
    private boolean wakePage() {
        WebView page = getBridge().getWebView();
        if (page == null || (awake == 0 && page.getWindowVisibility() == View.VISIBLE)) return false;
        if (awake++ == 0) page.dispatchWindowVisibilityChanged(View.VISIBLE);
        main.postDelayed(() -> {
            // The window's own visibility was never touched: the user may have opened the app.
            if (--awake == 0 && page.isAttachedToWindow()) {
                page.dispatchWindowVisibilityChanged(page.getWindowVisibility());
            }
        }, WatchLinkReceiver.HOLD_MS);
        return true;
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
            broadcast(c, device, body);
            call.resolve();
        } catch (JSONException e) {
            call.reject("not json");
        } finally {
            releaseAll();
        }
    }

    /**
     * A piece of an exercise picture, as bytes: "D", where it goes in the file (4 bytes, little
     * endian) and the bytes. No secret: the watch only stores it, under a name the state gave.
     */
    @PluginMethod
    public void sendBytes(PluginCall call) {
        Context c = getContext();
        String device = device(c);
        try {
            byte[] body = Base64.decode(call.getString("b64", ""), Base64.DEFAULT);
            if (!enabled(c) || device == null) {
                call.reject("off");
                return;
            }
            if (body.length < 6 || body[0] != 'D' || body.length > WatchLink.MAX_BYTES) {
                call.reject("not a piece");
                return;
            }
            broadcast(c, device, body);
            call.resolve();
        } catch (IllegalArgumentException e) {
            call.reject("not base64");
        } finally {
            releaseAll();
        }
    }

    private static void broadcast(Context c, String device, byte[] body) {
        // Gadgetbridge answers to the app that made replyTo, so it goes along every time: it
        // forgets us when it restarts.
        PendingIntent replyTo = PendingIntent.getBroadcast(
                c, 0, new Intent(c, WatchLinkReceiver.class), PendingIntent.FLAG_IMMUTABLE);
        c.sendBroadcast(new Intent(WatchLink.ACTION_SEND).setPackage(WatchLink.GADGETBRIDGE)
                .putExtra("device", device).putExtra("appId", WatchLink.APP_ID)
                .putExtra("payload", Base64.encodeToString(body, Base64.NO_WRAP))
                .putExtra("replyTo", replyTo));
    }

    /**
     * The watch cannot be told to open its app, so when a workout starts the page posts this and
     * Gadgetbridge passes it on to the watch. Without a title it takes the notice back.
     *
     * Gadgetbridge leaves out what is posted while the screen is on (unless told otherwise), and a
     * workout is started with the phone in the hand, so then it waits for the screen to go off.
     */
    @PluginMethod
    public void nudge(PluginCall call) {
        Context c = getContext();
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        String title = call.getString("title", "");
        dropWaiting(c);
        if (title == null || title.isEmpty() || !enabled(c)) {
            nm.cancel(NUDGE_ID);
            call.resolve();
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID,
                    c.getString(R.string.watch_channel_name), NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription(c.getString(R.string.watch_channel_desc));
            // The watch buzzes for it; the phone in the hand need not.
            channel.setSound(null, null);
            channel.enableVibration(false);
            nm.createNotificationChannel(channel);
        }
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(c, CHANNEL_ID) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_dumbbell).setContentTitle(title)
                .setContentText(call.getString("text", "")).setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(c, NUDGE_ID, open, PendingIntent.FLAG_IMMUTABLE));
        Notification n = b.build();
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        if (pm != null && pm.isInteractive()) {
            Context app = c.getApplicationContext();
            waiting = new BroadcastReceiver() {
                @Override
                public void onReceive(Context ctx, Intent intent) {
                    dropWaiting(app);
                    try { nm.notify(NUDGE_ID, n); } catch (Exception ignored) { }
                }
            };
            IntentFilter off = new IntentFilter(Intent.ACTION_SCREEN_OFF);
            if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(waiting, off, Context.RECEIVER_NOT_EXPORTED);
            else app.registerReceiver(waiting, off);
            call.resolve();
            return;
        }
        try {
            nm.notify(NUDGE_ID, n);
            call.resolve();
        } catch (Exception e) {
            call.reject("no notification");
        }
    }

    /** A notice still waiting for the screen to go off. */
    private static BroadcastReceiver waiting;

    private static void dropWaiting(Context c) {
        if (waiting == null) return;
        try { c.getApplicationContext().unregisterReceiver(waiting); } catch (Exception ignored) { }
        waiting = null;
    }
}
