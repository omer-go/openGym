package ch.duartesantos.opengym;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the watch app says, as Gadgetbridge hands it over. Exported, because Gadgetbridge is
 * another app, so anyone can call it: it does nothing until the link is on, and a set is only
 * taken with the secret that was sent to the watch.
 */
public class WatchLinkReceiver extends BroadcastReceiver {
    static final long HOLD_MS = 4000;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!WatchLink.ACTION_RECEIVED.equals(intent.getAction())) return;
        String device = WatchLinkPlugin.device(context);
        if (!WatchLinkPlugin.enabled(context)) return;
        String payload = intent.getStringExtra("payload");
        if (!WatchLink.ours(device, intent.getStringExtra("device"), intent.getStringExtra("appId"), payload)) return;
        String json;
        try {
            JSONObject msg = new JSONObject(new String(Base64.decode(payload, Base64.DEFAULT), StandardCharsets.UTF_8));
            if (!"hi".equals(msg.optString("t"))
                    && !WatchLink.same(WatchLinkPlugin.secret(context), msg.optString("k"))) {
                return;
            }
            msg.remove("k");
            json = msg.toString();
        } catch (JSONException | IllegalArgumentException e) {
            return;
        }
        // A page asleep keeps the process awake to answer, until it has (WatchLinkPlugin.deliver):
        // the next message waits meanwhile.
        PendingResult result = goAsync();
        if (!WatchLinkPlugin.deliver(json, result)) {
            result.finish();   // the app is closed; the watch keeps the set and asks again
            return;
        }
        new Handler(Looper.getMainLooper()).postDelayed(() -> WatchLinkPlugin.release(result), HOLD_MS);
    }
}
