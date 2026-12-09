package dev.terraweave.arcartx;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;

final class ArcartXBridge {
    private static final String NAME = "terraweave_arcartx";
    private static final int MAX_REQUEST_BYTES = 8192;
    private final ArcArtXDecorations plugin;
    private final Path requests;
    private final Path receipts;
    private final Path heartbeat;
    private final Gson gson = new Gson();
    private long nextWarning;

    record Request(int schema, String action, String world_uuid, String package_sha256, String original_operation_id) {}

    ArcartXBridge(ArcArtXDecorations plugin, Path folder) throws IOException {
        this.plugin = plugin;
        requests = Files.createDirectories(folder.resolve("requests"));
        receipts = Files.createDirectories(folder.resolve("receipts"));
        heartbeat = folder.resolve("heartbeat.json");
    }

    static UUID uuid(String text) {
        if (text == null || !text.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"))
            throw new IllegalArgumentException("无效的世界或操作 UUID");
        return UUID.fromString(text);
    }

    void stop() {
        try { Files.deleteIfExists(heartbeat); }
        catch (IOException error) { warn(error); }
    }

    void poll() {
        try {
            publishHeartbeat();
            String pending = plugin.pendingId();
            if (pending != null) {
                Path entry = requests.resolve(pending + ".json");
                if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                    receive(entry, pending);
                    return;
                }
            }
            try (var queue = Files.newDirectoryStream(requests, "*.json")) {
                for (Path entry : queue) {
                    if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) continue;
                    String file = entry.getFileName().toString();
                    String id = file.substring(0, file.length() - 5);
                    try { uuid(id); }
                    catch (IllegalArgumentException ignored) { continue; }
                    receive(entry, id);
                    return;
                }
            }
        } catch (Exception error) { warn(error); }
    }

    private void publishHeartbeat() throws IOException {
        JsonArray worlds = new JsonArray();
        for (var world : Bukkit.getWorlds()) {
            JsonObject entry = new JsonObject();
            entry.addProperty("world_uuid", world.getUID().toString());
            entry.addProperty("name", world.getName());
            entry.addProperty("dimension", world.getEnvironment().name());
            worlds.add(entry);
        }
        JsonObject state = new JsonObject();
        state.addProperty("schema", 1);
        state.addProperty("bridge", NAME);
        state.addProperty("at_ms", System.currentTimeMillis());
        state.addProperty("minecraft", Bukkit.getMinecraftVersion());
        state.addProperty("pending_operation_id", plugin.pendingId());
        state.add("worlds", worlds);
        atomic(heartbeat, state);
    }

    private void receive(Path entry, String id) throws Exception {
        Path receipt = receipts.resolve(id + ".json");
        if (Files.isRegularFile(receipt, LinkOption.NOFOLLOW_LINKS)) {
            // The first durable receipt binds this ID. Local clients compare its request hash.
            Files.deleteIfExists(entry);
            return;
        }
        byte[] raw;
        try (var stream = Files.newInputStream(entry)) {
            raw = stream.readNBytes(MAX_REQUEST_BYTES + 1);
        }
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(raw));
        JsonObject reply = new JsonObject();
        reply.addProperty("operation_id", id);
        reply.addProperty("request_hash", hash);
        try {
            if (raw.length > MAX_REQUEST_BYTES) throw new IllegalArgumentException("ArcartX 请求超过 8 KiB");
            Request request = gson.fromJson(new String(raw, StandardCharsets.UTF_8), Request.class);
            if (request == null || request.schema != 1) throw new IllegalArgumentException("无效的 ArcartX 请求格式");
            reply.addProperty("world_uuid", request.world_uuid);
            reply.addProperty("action", request.action);
            var result = plugin.executeRequest(id, hash, request);
            reply.addProperty("status", "complete");
            reply.addProperty("complete", true);
            reply.add("result", gson.toJsonTree(result));
        } catch (Exception error) {
            // Keep the queued request if its world transaction has been journaled but not completed.
            if (id.equals(plugin.pendingId())) throw error;
            reply.addProperty("status", "rejected");
            reply.addProperty("complete", false);
            reply.addProperty("error", error.getMessage());
            if (error instanceof ArcArtXDecorations.Conflict conflict) {
                JsonObject item = new JsonObject();
                item.add("position", gson.toJsonTree(conflict.position));
                item.addProperty("actual", conflict.actual);
                JsonArray conflicts = new JsonArray();
                conflicts.add(item);
                reply.add("conflicts", conflicts);
            }
        }
        atomic(receipt, reply);
        Files.deleteIfExists(entry);
    }

    private void atomic(Path file, JsonObject value) throws IOException {
        Path pending = Files.createTempFile(file.getParent(), "bridge-", ".pending");
        try {
            Files.writeString(pending, gson.toJson(value), StandardCharsets.UTF_8);
            Files.move(pending, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(pending);
        }
    }

    private void warn(Exception error) {
        long now = System.currentTimeMillis();
        if (now >= nextWarning) {
            nextWarning = now + 10_000;
            plugin.getLogger().warning("ArcartX 摆件桥接：" + error.getMessage());
        }
    }
}
