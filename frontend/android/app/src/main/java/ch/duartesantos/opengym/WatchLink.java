package ch.duartesantos.opengym;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.regex.Pattern;

/** The rules of the watch link that need nothing from Android (format: watch/README.md). */
final class WatchLink {
    static final String GADGETBRIDGE = "nodomain.freeyourgadget.gadgetbridge";
    static final String ACTION_SEND = GADGETBRIDGE + ".command.SEND_WATCH_APP_MESSAGE";
    static final String ACTION_RECEIVED = GADGETBRIDGE + ".action.WATCH_APP_MESSAGE";
    /** The openGym watch app. Decimal, as Gadgetbridge passes it. */
    static final String APP_ID = "3266002";
    /** What fits in one message to the watch, and more than the watch ever sends. */
    static final int MAX_BYTES = 3584;

    private static final Pattern MAC = Pattern.compile("([0-9A-F]{2}:){5}[0-9A-F]{2}");
    private static final Pattern BASE64 =
            Pattern.compile("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?");

    private WatchLink() {}

    /** The address the way Gadgetbridge writes it, or null when it is not one. */
    static String address(String s) {
        if (s == null) return null;
        String up = s.trim().toUpperCase(Locale.ROOT);
        return MAC.matcher(up).matches() ? up : null;
    }

    /** Whether a message is from our watch app on our watch, and worth decoding. */
    static boolean ours(String device, String from, String appId, String payload) {
        return device != null && device.equals(address(from)) && APP_ID.equals(appId)
                && payload != null && !payload.isEmpty()
                && payload.length() <= (MAX_BYTES + 2) / 3 * 4 && BASE64.matcher(payload).matches();
    }

    static boolean same(String secret, String given) {
        return secret != null && !secret.isEmpty() && given != null && MessageDigest.isEqual(
                secret.getBytes(StandardCharsets.UTF_8), given.getBytes(StandardCharsets.UTF_8));
    }

    static String newSecret() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }
}
