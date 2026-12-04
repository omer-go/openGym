package ch.duartesantos.opengym;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.health.connect.client.PermissionController;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * The switchboard for the health hub upload (HubUploader): where the hub is, which file
 * Gadgetbridge exports to, and leave to read weigh-ins from Health Connect. The token is kept in
 * this app's private preferences and never handed back to the page.
 *
 * Usage from JS (lib/hub-link.js):
 *   const Hub = registerPlugin('Hub');
 *   await Hub.configure({ url, token });   // empty url turns it off and forgets everything
 *   await Hub.status();                    // { configured, url, watchFile, lastRun, lastResult }
 *   await Hub.pickWatchFile();             // the system file picker, once: Gadgetbridge's export
 *   await Hub.requestBodyAccess();         // Health Connect: read weight and body composition
 *   await Hub.syncNow();                   // { workouts, watch, body }: sent | unchanged | skipped | failed
 */
@CapacitorPlugin(name = "Hub")
public class HubPlugin extends Plugin {
    private static final String PROVIDER = "com.google.android.apps.healthdata";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    static Set<String> bodyPermissions() {
        Set<String> p = new HashSet<>();
        for (String t : new String[] {"WEIGHT", "BODY_FAT", "LEAN_BODY_MASS", "BONE_MASS", "BODY_WATER_MASS", "BASAL_METABOLIC_RATE"}) {
            p.add("android.permission.health.READ_" + t);
        }
        // Without this one Health Connect only answers while the app is on screen.
        p.add("android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND");
        return p;
    }

    @Override
    public void load() {
        HubJobService.schedule(getContext());
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String url = call.getString("url", "").trim();
        String token = call.getString("token", "").trim();
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        SharedPreferences p = HubUploader.prefs(getContext());
        if (url.isEmpty()) {
            String watch = p.getString("watch_uri", "");
            if (!watch.isEmpty()) {
                try {
                    getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(watch), Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception e) {
                    // already gone
                }
            }
            p.edit().clear().apply();
        } else {
            if (!url.startsWith("https://") && !url.startsWith("http://")) {
                call.reject("The hub address must start with https://", "bad_url");
                return;
            }
            SharedPreferences.Editor e = p.edit().putString("url", url);
            if (!token.isEmpty()) e.putString("token", token);
            // a new hub has seen nothing yet
            e.remove("sha_state").remove("sha_watch").remove("sha_body").apply();
        }
        HubJobService.schedule(getContext());
        status(call);
    }

    @PluginMethod
    public void status(PluginCall call) {
        SharedPreferences p = HubUploader.prefs(getContext());
        JSObject r = new JSObject();
        r.put("configured", HubUploader.configured(getContext()));
        r.put("url", p.getString("url", ""));
        r.put("watchFile", !p.getString("watch_uri", "").isEmpty());
        r.put("lastRun", p.getLong("last_run", 0));
        try {
            r.put("lastResult", new JSONObject(p.getString("last_result", "{}")));
        } catch (Exception e) {
            r.put("lastResult", new JSObject());
        }
        call.resolve(r);
    }

    @PluginMethod
    public void pickWatchFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "watchFileResult");
    }

    @ActivityCallback
    private void watchFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (uri == null) {
            call.reject("No file chosen", "cancelled");
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            call.reject("That file cannot be kept open", "failed");
            return;
        }
        HubUploader.prefs(getContext()).edit().putString("watch_uri", uri.toString()).remove("sha_watch").apply();
        status(call);
    }

    @PluginMethod
    public void requestBodyAccess(PluginCall call) {
        ActivityResultContract<Set<String>, Set<String>> contract = PermissionController.createRequestPermissionResultContract(PROVIDER);
        try {
            startActivityForResult(call, contract.createIntent(getContext(), bodyPermissions()), "bodyAccessResult");
        } catch (Exception e) {
            call.reject("Health Connect is not available", "unavailable");
        }
    }

    @ActivityCallback
    private void bodyAccessResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        ActivityResultContract<Set<String>, Set<String>> contract = PermissionController.createRequestPermissionResultContract(PROVIDER);
        Set<String> got = contract.parseResult(result.getResultCode(), result.getData());
        JSObject r = new JSObject();
        r.put("weight", got != null && got.contains("android.permission.health.READ_WEIGHT"));
        r.put("background", got != null && got.contains("android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"));
        HubUploader.prefs(getContext()).edit().remove("sha_body").apply();
        call.resolve(r);
    }

    @PluginMethod
    public void syncNow(PluginCall call) {
        worker.execute(() -> {
            try {
                call.resolve(JSObject.fromJSONObject(HubUploader.run(getContext())));
            } catch (Exception e) {
                call.reject(e.getMessage(), "failed");
            }
        });
    }
}
