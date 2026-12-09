package terraweave.legacy;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;

final class LegacyStates {
    private final Map<Integer, String> states = new HashMap<>();
    private final Map<Integer, String> savedStates = new HashMap<>();
    private final Map<String, Integer> ids = new HashMap<>();

    LegacyStates(InputStream source) throws Exception {
        if (source == null) throw new IllegalStateException("Missing legacy block table");
        try (InputStreamReader reader = new InputStreamReader(source, StandardCharsets.UTF_8)) {
            for (JsonElement entry : new JsonParser().parse(reader).getAsJsonArray()) {
                JsonArray row = entry.getAsJsonArray();
                int raw = row.get(0).getAsInt();
                String state = row.get(1).getAsString();
                String saved = canonicalOrder(row.get(2).getAsString());
                states.put(raw, state);
                savedStates.put(raw, saved);
                if (writable(raw)) {
                    ids.putIfAbsent(state, raw);
                    ids.putIfAbsent(saved, raw);
                }
            }
        }
    }

    String state(int raw) {
        return states.getOrDefault(raw, "legacy:unmapped_" + (raw >> 4) + "[data=" + (raw & 15) + "]");
    }

    String savedState(int raw) {
        return savedStates.getOrDefault(raw, state(raw));
    }

    int resolve(String input) {
        if (input.equals("minecraft:cave_air") || input.equals("minecraft:void_air")) return 0;
        Integer raw = ids.get(canonicalOrder(input));
        if (raw == null) throw new IllegalArgumentException("Block state cannot be written in 1.12.2: " + input);
        return raw;
    }

    boolean canWrite(int raw) {
        return states.containsKey(raw) && writable(raw);
    }

    private static boolean writable(int raw) {
        int id = raw >> 4;
        // Tile entities need an exact NBT codec before they can participate in undo.
        if (id >= 219 && id <= 234) return false;
        switch (id) {
            case 23: case 25: case 26: case 36: case 52: case 54: case 61: case 62:
            case 63: case 68: case 84: case 116: case 117: case 119: case 130:
            case 137: case 138: case 140: case 144: case 146: case 149: case 150:
            case 154: case 158: case 176: case 177: case 209: case 210: case 211: case 255:
                return false;
            default:
                return true;
        }
    }

    private static String canonicalOrder(String value) {
        int bracket = value.indexOf('[');
        if (bracket < 0) return value;
        if (!value.endsWith("]")) throw new IllegalArgumentException("Invalid block state: " + value);
        Map<String, String> properties = new TreeMap<>();
        for (String part : value.substring(bracket + 1, value.length() - 1).split(",")) {
            int equals = part.indexOf('=');
            if (equals < 1 || properties.put(part.substring(0, equals), part.substring(equals + 1)) != null)
                throw new IllegalArgumentException("Invalid block state: " + value);
        }
        StringBuilder sorted = new StringBuilder(value.substring(0, bracket + 1));
        properties.forEach((key, property) -> sorted.append(key).append('=').append(property).append(','));
        return sorted.replace(sorted.length() - 1, sorted.length(), "]").toString();
    }
}
