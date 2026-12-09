package terraweave.legacy;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class LegacyBridge {
    interface WorldAccess {
        String name();
        String uuid();
        int read(int x, int y, int z); // -1 when the chunk does not exist.
        boolean write(int x, int y, int z, int raw);
        void save();
    }

    private static final String VERSION = "1.12.2";
    private static final String STATE_PROFILE = "1.20.1";
    private static final String REQUEST_NAME = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.json";
    private final Gson gson = new Gson();
    private final Path root, requests, receipts, intents;
    private final WorldAccess world;
    private final LegacyStates states;

    LegacyBridge(Path root, WorldAccess world, LegacyStates states) throws IOException {
        this.root = root;
        this.world = world;
        this.states = states;
        requests = Files.createDirectories(root.resolve("requests"));
        receipts = Files.createDirectories(root.resolve("receipts"));
        intents = Files.createDirectories(root.resolve("intents"));
    }

    void heartbeat() throws IOException {
        JsonObject info = new JsonObject();
        info.addProperty("world", world.name());
        info.addProperty("world_uuid", world.uuid());
        info.addProperty("minecraft", VERSION);
        info.addProperty("data_version", 1343);
        info.addProperty("state_profile", STATE_PROFILE);
        info.addProperty("template_details", 0);
        info.addProperty("sign_payload", 0);
        info.addProperty("block_entity_payload", 0);
        info.addProperty("at_ms", System.currentTimeMillis());
        atomic(root.resolve("heartbeat.json"), info);
    }

    void stop() throws IOException {
        Files.deleteIfExists(root.resolve("heartbeat.json"));
    }

    void poll() throws Exception {
        Path processing = first(REQUEST_NAME + "\\.processing");
        if (processing == null) {
            Path incoming = first(REQUEST_NAME);
            if (incoming == null) return;
            processing = incoming.resolveSibling(incoming.getFileName() + ".processing");
            Files.move(incoming, processing, StandardCopyOption.ATOMIC_MOVE);
        }
        String name = processing.getFileName().toString().substring(0, 41);
        Path receipt = receipts.resolve(name), intent = intents.resolve(name);
        if (Files.exists(receipt)) {
            Files.deleteIfExists(intent);
            Files.delete(processing);
            return;
        }
        byte[] bytes = readLimited(processing, 4_000_000);
        String hash = fingerprint(bytes);
        JsonObject response = new JsonObject();
        response.addProperty("request_hash", hash);
        try {
            JsonObject request = parse(bytes);
            validateRequest(request);
            JsonObject pending;
            if (Files.exists(intent)) {
                pending = parse(readLimited(intent, 8_000_000));
                if (!hash.equals(pending.get("request_hash").getAsString())) throw new IOException("Prepared request hash differs");
            } else {
                pending = prepare(request.getAsJsonArray("blocks"));
                pending.addProperty("request_hash", hash);
                atomic(intent, pending);
            }
            response.add("result", commit(pending));
            response.addProperty("ok", true);
        } catch (RuntimeException error) {
            if (Files.exists(intent)) throw error;
            response.addProperty("ok", false);
            response.addProperty("error", error.getMessage());
        }
        atomic(receipt, response);
        Files.deleteIfExists(intent);
        Files.delete(processing);
    }

    private void validateRequest(JsonObject request) {
        if (!"apply_blocks".equals(string(request, "action")) || !world.uuid().equals(string(request, "world_uuid")))
            throw new IllegalArgumentException("Invalid action or target world");
        if (request.has("minecraft") && !VERSION.equals(string(request, "minecraft")) && !STATE_PROFILE.equals(string(request, "minecraft")))
            throw new IllegalArgumentException("Design version cannot be mapped to 1.12.2");
        if (!request.has("durable") || !request.get("durable").isJsonPrimitive() || !request.getAsJsonPrimitive("durable").isBoolean() || !request.get("durable").getAsBoolean())
            throw new IllegalArgumentException("A durable request is required");
        if (request.has("template_details") || request.has("armor_stands") || request.has("physics") && request.get("physics").getAsBoolean())
            throw new IllegalArgumentException("1.12.2 bridge accepts ordinary blocks without physics");
        JsonArray blocks = request.getAsJsonArray("blocks");
        if (blocks == null || blocks.size() > 16384) throw new IllegalArgumentException("Invalid batch size");
    }

    private JsonObject prepare(JsonArray edits) {
        JsonObject pending = new JsonObject();
        JsonArray changes = new JsonArray(), conflicts = new JsonArray();
        List<JsonObject> validated = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        int already = 0;
        for (JsonElement element : edits) {
            JsonObject edit = element.getAsJsonObject();
            int x = integer(edit, "x", -30000000, 30000000), y = integer(edit, "y", 0, 255), z = integer(edit, "z", -30000000, 30000000);
            if (!seen.add(x + "," + y + "," + z) || edit.has("before_entity") || edit.has("after_entity") || edit.has("before_sign") || edit.has("after_sign"))
                throw new IllegalArgumentException("Duplicate coordinate or unsupported block entity payload");
            int before = verifiedState(edit, "before", "before_legacy"), after = verifiedState(edit, "state", "after_legacy");
            JsonObject item = position(x, y, z);
            item.addProperty("before_legacy", before);
            item.addProperty("after_legacy", after);
            item.addProperty("exact_before", edit.has("before_legacy"));
            item.addProperty("exact_after", edit.has("after_legacy"));
            validated.add(item);
        }
        for (JsonObject item : validated) {
            int x = item.get("x").getAsInt(), y = item.get("y").getAsInt(), z = item.get("z").getAsInt();
            int before = item.get("before_legacy").getAsInt(), after = item.get("after_legacy").getAsInt();
            int actual = world.read(x, y, z);
            if (actual == after || states.canWrite(actual) && !item.get("exact_after").getAsBoolean() && states.state(actual).equals(states.state(after))) {
                already++;
            } else if (!states.canWrite(actual) || (item.get("exact_before").getAsBoolean() ? actual != before : !states.state(actual).equals(states.state(before)))) {
                conflicts.add(conflict(item, actual, before));
            } else {
                JsonObject change = position(x, y, z);
                change.addProperty("before_legacy", actual);
                change.addProperty("after_legacy", after);
                change.addProperty("before", states.savedState(actual));
                change.addProperty("after", states.savedState(after));
                changes.add(change);
            }
        }
        pending.addProperty("already", already);
        pending.add("conflicts", conflicts);
        pending.add("changes", changes);
        return pending;
    }

    private int verifiedState(JsonObject edit, String key, String rawKey) {
        int canonical = states.resolve(string(edit, key));
        if (!edit.has(rawKey)) return canonical;
        int exact = integer(edit, rawKey, 0, 65535);
        if (!states.canWrite(exact) || !states.state(canonical).equals(states.state(exact)))
            throw new IllegalArgumentException("Legacy numeric state conflicts with " + key);
        return exact;
    }

    private JsonObject commit(JsonObject pending) throws IOException {
        JsonArray done = new JsonArray(), conflicts = pending.getAsJsonArray("conflicts");
        for (JsonElement element : pending.getAsJsonArray("changes")) {
            JsonObject change = element.getAsJsonObject();
            int x = change.get("x").getAsInt(), y = change.get("y").getAsInt(), z = change.get("z").getAsInt();
            int before = change.get("before_legacy").getAsInt(), after = change.get("after_legacy").getAsInt();
            int actual = world.read(x, y, z);
            if (actual != before && actual != after) {
                conflicts.add(conflict(change, actual, before));
                continue;
            }
            if (actual == before && (!world.write(x, y, z, after) || world.read(x, y, z) != after))
                throw new IOException("World rejected a prepared block at " + x + "," + y + "," + z);
            done.add(change);
        }
        if (done.size() > 0) world.save();
        JsonObject result = new JsonObject();
        result.addProperty("world_uuid", world.uuid());
        result.addProperty("minecraft", VERSION);
        result.addProperty("changed", done.size());
        result.addProperty("already", pending.get("already").getAsInt());
        result.addProperty("undoable", true);
        result.add("changes", done);
        result.add("conflicts", conflicts);
        return result;
    }

    private JsonObject conflict(JsonObject position, int actual, int before) {
        JsonObject conflict = new JsonObject();
        conflict.addProperty("coordinate", position.get("x").getAsInt() + "," + position.get("y").getAsInt() + "," + position.get("z").getAsInt());
        conflict.addProperty("expected", states.savedState(before));
        if (actual < 0) conflict.addProperty("reason", "missing_chunk");
        else conflict.addProperty("actual", states.state(actual));
        return conflict;
    }

    private static JsonObject position(int x, int y, int z) {
        JsonObject result = new JsonObject();
        result.addProperty("x", x); result.addProperty("y", y); result.addProperty("z", z);
        return result;
    }

    private static int integer(JsonObject input, String key, int min, int max) {
        JsonElement element = input.get(key);
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isNumber())
            throw new IllegalArgumentException("Expected integer " + key);
        int number = element.getAsBigDecimal().intValueExact();
        if (number < min || number > max) throw new IllegalArgumentException(key + " is out of range");
        return number;
    }

    private static String string(JsonObject input, String key) {
        JsonElement element = input.get(key);
        if (element == null || !element.isJsonPrimitive() || !element.getAsJsonPrimitive().isString() || element.getAsString().length() > 512)
            throw new IllegalArgumentException("Expected string " + key);
        return element.getAsString();
    }

    private Path first(String pattern) throws IOException {
        try (DirectoryStream<Path> files = Files.newDirectoryStream(requests)) {
            for (Path file : files) if (file.getFileName().toString().matches(pattern) && Files.isRegularFile(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return file;
        }
        return null;
    }

    private static byte[] readLimited(Path file, long max) throws IOException {
        if (Files.size(file) > max) throw new IOException("Bridge request exceeds " + max + " bytes");
        return Files.readAllBytes(file);
    }

    private static JsonObject parse(byte[] bytes) {
        return new JsonParser().parse(new String(bytes, StandardCharsets.UTF_8)).getAsJsonObject();
    }

    private static String fingerprint(byte[] bytes) throws Exception {
        StringBuilder text = new StringBuilder(64);
        for (byte value : MessageDigest.getInstance("SHA-256").digest(bytes)) text.append(String.format("%02x", value & 255));
        return text.toString();
    }

    private void atomic(Path target, JsonObject data) throws IOException {
        Path pending = target.resolveSibling(target.getFileName() + ".pending");
        Files.write(pending, gson.toJson(data).getBytes(StandardCharsets.UTF_8));
        try (FileChannel file = FileChannel.open(pending, StandardOpenOption.WRITE)) { file.force(true); }
        Files.move(pending, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
