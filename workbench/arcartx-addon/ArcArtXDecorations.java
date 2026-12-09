package dev.terraweave.arcartx;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.Skull;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipFile;

public final class ArcArtXDecorations extends JavaPlugin {
    private static final String SKULL_OWNER = "_arcartx_model_";
    private static final int MAX_PLACEMENTS = 2048;
    private static final long MAX_ARCHIVE = 96L * 1024 * 1024;
    private final Gson gson = new GsonBuilder().setPrettyPrinting().create();
    private Path imports;
    private Path ledger;
    private NamespacedKey modelKey;
    private NamespacedKey placementKey;
    private State state;
    private ArcartXBridge bridge;

    private record Manifest(int schema, String projectWorld, String paperWorld, String resourceSha256, List<Placement> placements) {}
    private record Placement(String id, String model, int[] position, int rotation) {}
    private record Position(int x, int y, int z) {
        @Override public String toString() { return x + ", " + y + ", " + z; }
    }
    private record Anchor(String id, String model, int rotation) {}
    private record Saved(String air, Anchor anchor) {}
    private record Change(Position position, String air, Anchor before, Anchor after) {}
    private record Operation(String id, String world, String reverses, List<Change> changes, String requestHash,
                             int placements, int already) {}
    private record State(int schema, List<Operation> operations, Operation pending) {}
    record Result(String world_uuid, String action, int changed_positions, int placements, int already,
                  boolean undoable, String original_operation_id) {}
    static final class Conflict extends IllegalArgumentException {
        final int[] position;
        final String actual;
        Conflict(Position position, Block block, String message) {
            super(message);
            this.position = new int[] { position.x, position.y, position.z };
            this.actual = block.getBlockData().getAsString();
        }
    }

    @Override public void onEnable() {
        try {
            imports = getDataFolder().toPath().resolve("imports");
            Files.createDirectories(imports);
            ledger = imports.resolveSibling("placements-ledger.json");
            modelKey = new NamespacedKey(Objects.requireNonNull(Bukkit.getPluginManager().getPlugin("ArcartX")), "arcartx_model");
            placementKey = new NamespacedKey(this, "placement");
            state = Files.exists(ledger) ? gson.fromJson(Files.readString(ledger), State.class) : new State(1, List.of(), null);
            if (state == null || state.schema != 1 || state.operations == null) throw new IOException("摆件账本格式无效");
            bridge = new ArcartXBridge(this, ledger.getParent());
        } catch (Exception exception) {
            getLogger().severe("无法启动： " + exception.getMessage());
            Bukkit.getPluginManager().disablePlugin(this);
            return;
        }
        if (state.pending != null) {
            try { finishPending(); }
            catch (Exception exception) { getLogger().warning("待恢复 " + state.pending.id + "： " + exception.getMessage()); }
        }
        Bukkit.getScheduler().runTaskTimer(this, bridge::poll, 1L, 10L);
    }

    @Override public void onDisable() {
        if (bridge != null) bridge.stop();
    }

    String pendingId() {
        return state.pending == null ? null : state.pending.id;
    }

    Result executeRequest(String id, String requestHash, ArcartXBridge.Request request) throws Exception {
        finishPending();
        Operation previous = state.operations.stream().filter(item -> item.id.equals(id)).findFirst().orElse(null);
        if (previous != null) {
            if (!requestHash.equals(previous.requestHash)) throw new IllegalArgumentException("该操作 ID 已用于其他请求");
            return result(previous);
        }
        World world = Bukkit.getWorld(ArcartXBridge.uuid(request.world_uuid()));
        if (world == null) throw new IllegalArgumentException("指定世界未加载：" + request.world_uuid());
        if ("import".equals(request.action()) && request.package_sha256() != null &&
            request.package_sha256().matches("[a-f0-9]{64}") && request.original_operation_id() == null) {
            String hash = request.package_sha256();
            return importPack(world, readPack(hash + ".twax.zip", hash), id, requestHash);
        }
        if ("undo".equals(request.action()) && request.package_sha256() == null) {
            String original = ArcartXBridge.uuid(request.original_operation_id()).toString();
            return undo(original, world, id, requestHash);
        }
        throw new IllegalArgumentException("无效的 ArcartX 摆件桥接请求");
    }

    @Override public boolean onCommand(CommandSender sender, Command command, String alias, String[] args) {
        try {
            if (args.length == 1 && args[0].equalsIgnoreCase("list")) {
                if (state.pending != null) sender.sendMessage("待恢复事务 " + state.pending.id);
                var operations = state.operations;
                for (int i = operations.size() - 1; i >= Math.max(0, operations.size() - 12); i--) {
                    var item = operations.get(i);
                    sender.sendMessage(item.id + " · " + (item.reverses == null ? "导入" : "撤销 " + item.reverses) + " · " + item.changes.size() + " 格");
                }
                if (operations.isEmpty()) sender.sendMessage("还没有摆件写入记录。");
                return true;
            }
            if (args.length == 3 && args[0].equalsIgnoreCase("import")) {
                finishPending();
                World world = Bukkit.getWorld(args[2]);
                if (world == null) throw new IllegalArgumentException("目标世界未加载：" + args[2]);
                String id = UUID.randomUUID().toString();
                Result result = importPack(world, readPack(args[1], null), id, null);
                sender.sendMessage(result.changed_positions == 0 ? "这些摆件已导入，未重复放置。" :
                    "导入完成 · " + result.changed_positions + " 格 · 操作 ID " + id);
                return true;
            }
            if (args.length == 2 && args[0].equalsIgnoreCase("undo")) {
                finishPending();
                Result result = undo(args[1], null, UUID.randomUUID().toString(), null);
                sender.sendMessage(result.changed_positions == 0 ? "该导入已经撤销。" :
                    "撤销完成 · " + result.changed_positions + " 格 · 原操作 " + args[1]);
                return true;
            }
            return false;
        } catch (Exception exception) {
            sender.sendMessage("操作未完成：" + exception.getMessage());
            return true;
        }
    }

    private Manifest readPack(String filename, String expectedHash) throws Exception {
        if (!filename.matches("[a-zA-Z0-9_-]+\\.twax\\.zip")) throw new IllegalArgumentException("请指定 imports 目录中的 .twax.zip 文件名");
        Path file = imports.resolve(filename);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > MAX_ARCHIVE)
            throw new IllegalArgumentException("找不到导出包，或导出包超过 96 MiB");
        if (expectedHash != null && !expectedHash.equals(hashArchive(Files.newInputStream(file))))
            throw new IllegalArgumentException("摆件包与已提交的 SHA-256 不一致");
        try (ZipFile zip = new ZipFile(file.toFile(), StandardCharsets.UTF_8)) {
            var manifestEntry = zip.getEntry("placements.json");
            var resources = zip.getEntry("arcartx-resources.zip");
            if (zip.size() != 2 || manifestEntry == null || resources == null ||
                manifestEntry.isDirectory() || resources.isDirectory() || resources.getSize() > MAX_ARCHIVE)
                throw new IllegalArgumentException("导出包缺少摆件清单或资源包");
            Manifest manifest;
            try (var stream = zip.getInputStream(manifestEntry)) {
                byte[] json = stream.readNBytes(1024 * 1024 + 1);
                if (json.length > 1024 * 1024) throw new IllegalArgumentException("摆件清单超过 1 MiB");
                manifest = gson.fromJson(new String(json, StandardCharsets.UTF_8), Manifest.class);
            }
            if (manifest == null || manifest.schema != 1 || manifest.projectWorld == null || manifest.projectWorld.isBlank() ||
                manifest.placements == null || manifest.placements.isEmpty() || manifest.placements.size() > MAX_PLACEMENTS)
                throw new IllegalArgumentException("摆件清单无效或超出 2048 项");
            if (!hashArchive(zip.getInputStream(resources)).equals(manifest.resourceSha256))
                throw new IllegalArgumentException("资源包校验失败，请重新导出");
            return manifest;
        }
    }

    private static String hashArchive(InputStream input) throws Exception {
        var hash = MessageDigest.getInstance("SHA-256");
        try (var stream = new DigestInputStream(input, hash)) {
            byte[] buffer = new byte[8192];
            long total = 0;
            for (int n; (n = stream.read(buffer)) != -1;) {
                total += n;
                if (total > MAX_ARCHIVE) throw new IllegalArgumentException("摆件或资源包超过 96 MiB");
            }
            if (total == 0) throw new IllegalArgumentException("摆件或资源包为空");
        }
        return HexFormat.of().formatHex(hash.digest());
    }

    private Result importPack(World world, Manifest pack, String id, String requestHash) throws Exception {
        if (pack.paperWorld != null && !world.getUID().toString().equals(pack.paperWorld))
            throw new IllegalArgumentException("导出包绑定了另一个 Paper 世界");
        Map<Position, Saved> saved = placements(world.getUID().toString());
        Map<String, Position> oldPositions = new HashMap<>();
        saved.forEach((position, entry) -> oldPositions.put(entry.anchor.id, position));
        Set<String> ids = new HashSet<>();
        Map<Position, Anchor> requested = new LinkedHashMap<>();
        Set<Position> affected = new java.util.LinkedHashSet<>();
        for (Placement item : pack.placements) {
            if (item == null || item.id == null || !item.id.equals(UUID.fromString(item.id).toString()) ||
                item.model == null || !item.model.matches("tw_[a-f0-9]{32}") ||
                item.position == null || item.position.length != 3 || item.rotation < 0 || item.rotation > 15 ||
                !ids.add(item.id)) throw new IllegalArgumentException("清单中有无效或重复的摆件");
            Position pos = new Position(item.position[0], item.position[1], item.position[2]);
            checkPosition(world, pos);
            if (requested.putIfAbsent(pos, new Anchor(item.id, item.model, item.rotation)) != null)
                throw new IllegalArgumentException("多个摆件占用 " + pos);
            if (oldPositions.containsKey(item.id)) affected.add(oldPositions.get(item.id));
            affected.add(pos);
        }
        List<Change> changes = new ArrayList<>();
        Set<Long> loadedChunks = new HashSet<>();
        for (Position pos : affected) {
            Block block = readBlock(world, pos, loadedChunks);
            Saved before = saved.get(pos);
            if (before != null && (!ids.contains(before.anchor.id) || !matches(block, before.air, before.anchor)))
                throw new Conflict(pos, block, "位置 " + pos + " 的摆件已被其他操作修改或占用");
            if (before == null && !block.getType().isAir())
                throw new Conflict(pos, block, "位置 " + pos + " 已有 " + block.getType().getKey() + "，整批未写入");
            Anchor after = requested.get(pos);
            Anchor previous = before == null ? null : before.anchor;
            if (!Objects.equals(previous, after))
                changes.add(new Change(pos, before == null ? block.getBlockData().getAsString() : before.air, previous, after));
        }
        int already = 0;
        for (var entry : requested.entrySet()) {
            Saved old = saved.get(entry.getKey());
            if (old != null && old.anchor.equals(entry.getValue())) already++;
        }
        Operation op = new Operation(id, world.getUID().toString(), null, changes, requestHash, requested.size(), already);
        if (!changes.isEmpty()) begin(op);
        return result(op);
    }

    private Result undo(String id, World target, String operationId, String requestHash) throws Exception {
        Operation original = state.operations.stream().filter(item -> item.id.equals(id) && item.reverses == null)
            .findFirst().orElseThrow(() -> new IllegalArgumentException("找不到导入记录 " + id));
        if (target != null && !target.getUID().toString().equals(original.world))
            throw new IllegalArgumentException("导入记录属于另一个世界");
        if (state.operations.stream().anyMatch(item -> id.equals(item.reverses))) {
            return new Result(original.world, "undo", 0, original.placements, 0, false, id);
        }
        World world = findWorld(original);
        var saved = placements(original.world);
        List<Change> inverse = new ArrayList<>();
        Set<Long> loadedChunks = new HashSet<>();
        for (Change c : original.changes) {
            Saved entry = saved.get(c.position);
            Block block = readBlock(world, c.position, loadedChunks);
            if (!Objects.equals(entry == null ? null : entry.anchor, c.after) ||
                !matches(block, c.air, c.after))
                throw new Conflict(c.position, block, "位置 " + c.position + " 有后续改动，整批未撤销");
            inverse.add(new Change(c.position, c.air, c.after, c.before));
        }
        Operation op = new Operation(operationId, original.world, id, inverse, requestHash, original.placements, 0);
        begin(op);
        return result(op);
    }

    private static Result result(Operation op) {
        return new Result(op.world, op.reverses == null ? "import" : "undo", op.changes.size(), op.placements, op.already,
            op.reverses == null && !op.changes.isEmpty(), op.reverses);
    }

    private Map<Position, Saved> placements(String world) {
        Map<Position, Saved> saved = new HashMap<>();
        for (Operation op : state.operations) if (world.equals(op.world)) applyToIndex(saved, op);
        return saved;
    }

    private static void applyToIndex(Map<Position, Saved> saved, Operation op) {
        for (Change c : op.changes) {
            if (c.after == null) saved.remove(c.position);
            else saved.put(c.position, new Saved(c.air, c.after));
        }
    }

    private void begin(Operation op) throws Exception {
        Map<Position, Saved> future = placements(op.world);
        applyToIndex(future, op);
        Set<String> remaining = new HashSet<>();
        for (Saved item : future.values()) if (!remaining.add(item.anchor.id))
            throw new IllegalArgumentException("操作会在多个位置留下同一个摆件");
        persist(new State(1, state.operations, op));
        finishPending();
    }

    private void finishPending() throws Exception {
        Operation op = state.pending;
        if (op == null) return;
        World world = findWorld(op);
        Set<Long> loadedChunks = new HashSet<>();
        for (Change c : op.changes) {
            Block block = readBlock(world, c.position, loadedChunks);
            if (!matches(block, c.air, c.before) && !matches(block, c.air, c.after))
                throw new IllegalArgumentException("事务 " + op.id + " 的位置 " + c.position + " 已有外部改动");
        }
        for (Change c : op.changes) {
            Block block = world.getBlockAt(c.position.x, c.position.y, c.position.z);
            if (!matches(block, c.air, c.after)) {
                try { write(block, c.air, c.after); }
                catch (RuntimeException error) {
                    try { write(block, c.air, c.before); }
                    catch (RuntimeException restoreError) { error.addSuppressed(restoreError); }
                    throw error;
                }
            }
        }
        world.save();
        List<Operation> completed = new ArrayList<>(state.operations);
        completed.add(op);
        persist(new State(1, completed, null));
    }

    private void persist(State next) throws IOException {
        Path tmp = Files.createTempFile(ledger.getParent(), "placements-", ".pending");
        try {
            Files.writeString(tmp, gson.toJson(next), StandardCharsets.UTF_8);
            Files.move(tmp, ledger, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            state = next;
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    private World findWorld(Operation op) {
        World world = Bukkit.getWorld(UUID.fromString(op.world));
        if (world == null) throw new IllegalArgumentException("事务所属世界未加载 " + op.world);
        return world;
    }

    private static void checkPosition(World world, Position pos) {
        if (Math.abs((long) pos.x) >= 30_000_000L || Math.abs((long) pos.z) >= 30_000_000L ||
            pos.y < world.getMinHeight() || pos.y >= world.getMaxHeight())
            throw new IllegalArgumentException("摆件超出世界范围 " + pos);
    }

    private static Block readBlock(World world, Position pos, Set<Long> loadedChunks) {
        checkPosition(world, pos);
        int cx = pos.x >> 4, cz = pos.z >> 4;
        if (loadedChunks.add(((long) cx << 32) | (cz & 0xFFFFFFFFL))) {
            if (loadedChunks.size() > 128) throw new IllegalArgumentException("单批最多涉及 128 个区块，请分批导入");
            if (!world.isChunkLoaded(cx, cz) && (!world.isChunkGenerated(cx, cz) || !world.loadChunk(cx, cz, false)))
                throw new IllegalArgumentException("位置 " + pos + " 的区块未生成或无法加载");
        }
        return world.getBlockAt(pos.x, pos.y, pos.z);
    }

    private static String headData(Anchor anchor) {
        return "minecraft:player_head[rotation=" + anchor.rotation + "]";
    }

    private boolean matches(Block block, String air, Anchor expected) {
        if (expected == null) return block.getType().isAir() && block.getBlockData().getAsString().equals(air);
        if (block.getType() != Material.PLAYER_HEAD || !block.getBlockData().getAsString().equals(headData(expected)) ||
            !(block.getState() instanceof Skull skull) || !SKULL_OWNER.equals(skull.getOwner())) return false;
        var data = skull.getPersistentDataContainer();
        return data.getKeys().equals(Set.of(modelKey, placementKey)) &&
            expected.id.equals(data.get(placementKey, PersistentDataType.STRING)) &&
            expected.model.equals(data.get(modelKey, PersistentDataType.STRING));
    }

    private void write(Block block, String air, Anchor anchor) {
        if (anchor == null) {
            block.setBlockData(Bukkit.createBlockData(air), false);
        } else {
            block.setBlockData(Bukkit.createBlockData(headData(anchor)), false);
            Skull skull = (Skull) block.getState();
            if (!skull.setOwner(SKULL_OWNER)) throw new IllegalStateException("无法设置 ArcartX 头颅标记 " + block.getLocation());
            skull.getPersistentDataContainer().set(modelKey, PersistentDataType.STRING, anchor.model);
            skull.getPersistentDataContainer().set(placementKey, PersistentDataType.STRING, anchor.id);
            if (!skull.update(false, false)) throw new IllegalStateException("无法保存 ArcartX 头颅数据");
        }
        if (!matches(block, air, anchor)) throw new IllegalStateException("核对实际写入的头颅数据失败");
    }
}
