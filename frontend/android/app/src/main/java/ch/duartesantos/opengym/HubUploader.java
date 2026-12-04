package ch.duartesantos.opengym;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.records.BasalMetabolicRateRecord;
import androidx.health.connect.client.records.BodyFatRecord;
import androidx.health.connect.client.records.BodyWaterMassRecord;
import androidx.health.connect.client.records.BoneMassRecord;
import androidx.health.connect.client.records.LeanBodyMassRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.WeightRecord;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlin.jvm.JvmClassMappingKt;
import kotlinx.coroutines.BuildersKt;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Sends this phone's health data to the owner's own health hub: the workouts (the state file the
 * app already mirrors to disk), the watch database Gadgetbridge exports, and the weigh-ins other
 * apps left in Health Connect. Off until a hub address and a device token are set (HubPlugin);
 * nothing leaves the phone before that, and it only ever goes to that one address.
 *
 * Runs from HubJobService in the background and from HubPlugin.syncNow while the app is open.
 * Each part is sent on its own, so one that fails (no permission yet, no export file picked)
 * does not hold the others back. A part that has not changed since it was last accepted is not
 * sent again.
 */
final class HubUploader {
    static final String PREFS = "hub_link";
    static final String STATE_FILE = "opengym-state.json";
    private static final String PROVIDER = "com.google.android.apps.healthdata";
    private static final long BODY_WINDOW_DAYS = 30;
    private static final Object LOCK = new Object();

    private HubUploader() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean configured(Context c) {
        SharedPreferences p = prefs(c);
        return !p.getString("url", "").isEmpty() && !p.getString("token", "").isEmpty();
    }

    /** One line per part: "sent", "unchanged", "skipped: why" or "failed: why". */
    static JSONObject run(Context c) {
        JSONObject out = new JSONObject();
        synchronized (LOCK) {
            try {
                if (!configured(c)) {
                    out.put("configured", false);
                    return out;
                }
                out.put("configured", true);
                out.put("workouts", part(c, "state", () -> sendState(c)));
                out.put("watch", part(c, "watch", () -> sendWatch(c)));
                out.put("body", part(c, "body", () -> sendBody(c)));
                prefs(c).edit().putLong("last_run", System.currentTimeMillis()).putString("last_result", out.toString()).apply();
            } catch (Exception e) {
                // only JSONException from put(), which cannot happen with these keys
            }
        }
        return out;
    }

    private interface Part {
        String send() throws Exception;
    }

    private static String part(Context c, String name, Part p) {
        try {
            String r = p.send();
            if ("sent".equals(r)) prefs(c).edit().putLong("last_ok_" + name, System.currentTimeMillis()).apply();
            return r;
        } catch (SecurityException e) {
            return "skipped: no permission";
        } catch (Exception e) {
            String m = e.getMessage();
            return "failed: " + (m == null ? e.getClass().getSimpleName() : m);
        }
    }

    private static String sendState(Context c) throws Exception {
        File f = new File(c.getFilesDir(), STATE_FILE);
        if (!f.isFile() || f.length() == 0) return "skipped: nothing saved yet";
        byte[] body = readAll(new FileInputStream(f));
        return sendIfChanged(c, "state", body, "/api/ingest/opengym", "application/json");
    }

    private static String sendWatch(Context c) throws Exception {
        String uri = prefs(c).getString("watch_uri", "");
        if (uri.isEmpty()) return "skipped: no export file chosen";
        byte[] body;
        try (InputStream in = c.getContentResolver().openInputStream(Uri.parse(uri))) {
            if (in == null) return "failed: cannot open the export file";
            body = readAll(in);
        }
        if (body.length < 100 || !new String(body, 0, 15, StandardCharsets.US_ASCII).equals("SQLite format 3")) {
            return "failed: the chosen file is not a Gadgetbridge database";
        }
        return sendIfChanged(c, "watch", body, "/api/ingest/gadgetbridge", "application/octet-stream");
    }

    private static String sendBody(Context c) throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return "skipped: no Health Connect";
        if (HealthConnectClient.Companion.getSdkStatus(c, PROVIDER) != HealthConnectClient.SDK_AVAILABLE) return "skipped: no Health Connect";
        HealthConnectClient client = HealthConnectClient.Companion.getOrCreate(c, PROVIDER);
        Instant since = Instant.now().minusSeconds(BODY_WINDOW_DAYS * 86400);
        String own = c.getPackageName();
        JSONArray records = new JSONArray();
        for (Record r : read(client, WeightRecord.class, since)) {
            WeightRecord w = (WeightRecord) r;
            if (!own.equals(w.getMetadata().getDataOrigin().getPackageName())) add(records, "weight", w.getTime(), w.getWeight().getKilograms());
        }
        if (records.length() == 0) return "skipped: no weigh-ins from other apps";
        for (Record r : readQuietly(client, BodyFatRecord.class, since)) {
            BodyFatRecord x = (BodyFatRecord) r;
            add(records, "body_fat", x.getTime(), x.getPercentage().getValue());
        }
        for (Record r : readQuietly(client, LeanBodyMassRecord.class, since)) {
            LeanBodyMassRecord x = (LeanBodyMassRecord) r;
            add(records, "lean_mass", x.getTime(), x.getMass().getKilograms());
        }
        for (Record r : readQuietly(client, BoneMassRecord.class, since)) {
            BoneMassRecord x = (BoneMassRecord) r;
            add(records, "bone_mass", x.getTime(), x.getMass().getKilograms());
        }
        for (Record r : readQuietly(client, BodyWaterMassRecord.class, since)) {
            BodyWaterMassRecord x = (BodyWaterMassRecord) r;
            add(records, "water_mass", x.getTime(), x.getMass().getKilograms());
        }
        for (Record r : readQuietly(client, BasalMetabolicRateRecord.class, since)) {
            BasalMetabolicRateRecord x = (BasalMetabolicRateRecord) r;
            add(records, "bmr", x.getTime(), x.getBasalMetabolicRate().getKilocaloriesPerDay());
        }
        byte[] body = new JSONObject().put("records", records).toString().getBytes(StandardCharsets.UTF_8);
        return sendIfChanged(c, "body", body, "/api/ingest/body", "application/json");
    }

    private static void add(JSONArray to, String type, Instant at, double value) throws Exception {
        to.put(new JSONObject().put("type", type).put("ts", at.getEpochSecond()).put("value", value));
    }

    /** Weight is the one type the upload cannot do without; the others are read if allowed. */
    private static List<? extends Record> readQuietly(HealthConnectClient client, Class<? extends Record> type, Instant since) {
        try {
            return read(client, type, since);
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static List<? extends Record> read(HealthConnectClient client, Class<? extends Record> type, Instant since) throws InterruptedException {
        ReadRecordsRequest request = new ReadRecordsRequest(JvmClassMappingKt.getKotlinClass(type),
                TimeRangeFilter.after(since), Collections.emptySet(), true, 1000, null);
        ReadRecordsResponse response = (ReadRecordsResponse) BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE,
                (scope, cont) -> client.readRecords(request, cont));
        return response.getRecords();
    }

    private static String sendIfChanged(Context c, String name, byte[] body, String path, String type) throws Exception {
        String sha = sha256(body);
        SharedPreferences p = prefs(c);
        if (sha.equals(p.getString("sha_" + name, ""))) return "unchanged";
        post(p.getString("url", ""), p.getString("token", ""), path, type, body);
        p.edit().putString("sha_" + name, sha).apply();
        return "sent";
    }

    private static void post(String base, String token, String path, String type, byte[] body) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(base + path).openConnection();
        try {
            con.setRequestMethod("POST");
            con.setConnectTimeout(15000);
            con.setReadTimeout(60000);
            con.setDoOutput(true);
            con.setFixedLengthStreamingMode(body.length);
            con.setRequestProperty("Authorization", "Bearer " + token);
            con.setRequestProperty("Content-Type", type);
            try (OutputStream out = con.getOutputStream()) {
                out.write(body);
            }
            int code = con.getResponseCode();
            if (code < 200 || code >= 300) throw new java.io.IOException("the hub answered " + code);
        } finally {
            con.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        try (InputStream src = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            for (int n; (n = src.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static String sha256(byte[] b) throws Exception {
        StringBuilder s = new StringBuilder();
        for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) s.append(String.format("%02x", x));
        return s.toString();
    }
}
