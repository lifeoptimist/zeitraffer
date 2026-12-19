package de.dresdenlive.app;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;

/**
 * Filtert einen GTFS-RT-Feed (Protobuf) auf bekannte Fahrten, ohne ihn
 * vollständig zu dekodieren: Einträge werden unverändert kopiert, wenn ihre
 * trip_id (TripUpdate oder an einen Hinweis gebunden) im Fahrplan vorkommt.
 */
final class FeedFilter {
    private FeedFilter() {}

    private static final class R {
        final byte[] b;
        int pos;
        final int end;

        R(byte[] b, int pos, int end) {
            this.b = b;
            this.pos = pos;
            this.end = end;
        }

        boolean more() {
            return pos < end;
        }

        long varint() {
            long v = 0;
            int shift = 0;
            while (true) {
                if (pos >= end) throw new IllegalStateException("abgeschnitten");
                int x = b[pos++] & 0xff;
                if (shift < 64) v |= (long) (x & 0x7f) << shift;
                if ((x & 0x80) == 0) return v;
                shift += 7;
            }
        }

        /** liest Länge und liefert [start, end] */
        int[] bytes() {
            int len = (int) varint();
            int s = pos;
            pos += len;
            if (pos > end || len < 0) throw new IllegalStateException("abgeschnitten");
            return new int[] {s, pos};
        }

        void skip(int wire) {
            switch (wire) {
                case 0: varint(); break;
                case 1: pos += 8; break;
                case 2: bytes(); break;
                case 5: pos += 4; break;
                default: throw new IllegalStateException("Typ " + wire);
            }
        }
    }

    static byte[] filter(byte[] buf, Set<String> keep) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream(buf.length / 8);
            R r = new R(buf, 0, buf.length);
            while (r.more()) {
                int start = r.pos;
                long tag = r.varint();
                int field = (int) (tag >>> 3);
                int wire = (int) (tag & 7);
                if (field == 2 && wire == 2) {
                    int[] e = r.bytes();
                    if (!entityMatches(buf, e[0], e[1], keep)) continue;
                } else {
                    r.skip(wire);
                }
                out.write(buf, start, r.pos - start);
            }
            return out.toByteArray();
        } catch (RuntimeException e) {
            return buf; // im Zweifel ungefiltert weiterreichen
        }
    }

    private static boolean entityMatches(byte[] buf, int s, int end, Set<String> keep) {
        R e = new R(buf, s, end);
        while (e.more()) {
            long tag = e.varint();
            int f = (int) (tag >>> 3);
            int w = (int) (tag & 7);
            if (f == 3 && w == 2) { // TripUpdate → trip (1) → trip_id (1)
                int[] tu = e.bytes();
                String id = tripIdIn(buf, tu[0], tu[1], 1);
                return id != null && keep.contains(id);
            }
            if (f == 5 && w == 2) { // Alert → informed_entity (5) → trip (4) → trip_id (1)
                int[] al = e.bytes();
                R a = new R(buf, al[0], al[1]);
                while (a.more()) {
                    long t = a.varint();
                    if ((t >>> 3) == 5 && (t & 7) == 2) {
                        int[] sel = a.bytes();
                        String id = tripIdIn(buf, sel[0], sel[1], 4);
                        if (id != null && keep.contains(id)) return true;
                    } else {
                        a.skip((int) (t & 7));
                    }
                }
                return false;
            }
            e.skip(w);
        }
        return false;
    }

    /** trip_id aus dem TripDescriptor im Feld `descField` der Nachricht [s, end) */
    private static String tripIdIn(byte[] buf, int s, int end, int descField) {
        R m = new R(buf, s, end);
        while (m.more()) {
            long t = m.varint();
            if ((t >>> 3) == descField && (t & 7) == 2) {
                int[] d = m.bytes();
                R td = new R(buf, d[0], d[1]);
                while (td.more()) {
                    long u = td.varint();
                    if ((u >>> 3) == 1 && (u & 7) == 2) {
                        int[] id = td.bytes();
                        return new String(buf, id[0], id[1] - id[0], StandardCharsets.UTF_8);
                    }
                    td.skip((int) (u & 7));
                }
                return null;
            }
            m.skip((int) (t & 7));
        }
        return null;
    }
}
