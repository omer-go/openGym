package ch.duartesantos.opengym;

import static org.junit.Assert.*;

import org.junit.Test;

public class WatchLinkTest {
    private static final String MAC = "AA:BB:CC:DD:EE:0F";

    @Test
    public void addressIsNormalizedOrRefused() {
        assertEquals(MAC, WatchLink.address(" aa:bb:cc:dd:ee:0f "));
        for (String s : new String[] {null, "", "AA:BB:CC:DD:EE", "AA-BB-CC-DD-EE-0F", "GG:BB:CC:DD:EE:0F", MAC + ":00"}) {
            assertNull(s, WatchLink.address(s));
        }
    }

    @Test
    public void onlyOurWatchAndAppPass() {
        assertTrue(WatchLink.ours(MAC, MAC, "3266002", "e30="));
        assertFalse(WatchLink.ours(null, MAC, "3266002", "e30="));
        assertFalse(WatchLink.ours(MAC, "AA:BB:CC:DD:EE:00", "3266002", "e30="));
        assertFalse(WatchLink.ours(MAC, null, "3266002", "e30="));
        assertFalse(WatchLink.ours(MAC, MAC, "3266001", "e30="));
        assertFalse(WatchLink.ours(MAC, MAC, null, "e30="));
    }

    @Test
    public void payloadMustBeBase64AndShort() {
        for (String s : new String[] {null, "", "e30", "e3\n0=", "e30=e30=", "****"}) {
            assertFalse(WatchLink.ours(MAC, MAC, "3266002", s));
        }
        assertTrue(WatchLink.ours(MAC, MAC, "3266002", "AAAA".repeat(1194)));
        assertFalse(WatchLink.ours(MAC, MAC, "3266002", "AAAA".repeat(1196)));
    }

    @Test
    public void secretMustMatch() {
        String s = WatchLink.newSecret();
        assertEquals(32, s.length());
        assertNotEquals(s, WatchLink.newSecret());
        assertTrue(WatchLink.same(s, new String(s)));
        assertFalse(WatchLink.same(s, s + "0"));
        assertFalse(WatchLink.same(s, null));
        assertFalse(WatchLink.same("", ""));
        assertFalse(WatchLink.same(null, ""));
    }
}
