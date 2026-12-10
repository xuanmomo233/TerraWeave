package terraweave.legacy;

import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.plugin.java.JavaPlugin;
import java.lang.reflect.Method;

public final class TerraWeaveLegacy extends JavaPlugin {
    private LegacyBridge bridge;
    private String lastError;

    @Override public void onEnable() {
        String version = getServer().getBukkitVersion().split("-", 2)[0];
        if (!"1.12.2".equals(version)) throw new IllegalStateException("TerraWeaveLegacy requires Minecraft 1.12.2");
        saveDefaultConfig();
        String configured = getConfig().getString("world", "").trim();
        World world = configured.isEmpty() ? getServer().getWorlds().get(0) : getServer().getWorld(configured);
        if (world == null) throw new IllegalArgumentException("Unknown Bukkit world: " + configured);
        try {
            Object level=world.getClass().getMethod("getHandle").invoke(world);
            Method flush=level.getClass().getMethod("flushSave");
            LegacyStates states = new LegacyStates(getResource("legacy-states.json"));
            bridge = new LegacyBridge(getDataFolder().toPath(), new LegacyBridge.WorldAccess() {
                @Override public String name() { return world.getName(); }
                @Override public String uuid() { return world.getUID().toString(); }
                @Override public int read(int x, int y, int z) {
                    int cx = x >> 4, cz = z >> 4;
                    if (!world.isChunkLoaded(cx, cz) && !world.loadChunk(cx, cz, false)) return -1;
                    Block block = world.getBlockAt(x, y, z);
                    return block.getTypeId() * 16 + (block.getData() & 15);
                }
                @Override public boolean write(int x, int y, int z, int raw) {
                    return world.getBlockAt(x, y, z).setTypeIdAndData(raw >> 4, (byte) (raw & 15), false);
                }
                @Override public void save() {
                    world.save();
                    try { flush.invoke(level); }
                    catch(ReflectiveOperationException error) { throw new IllegalStateException("Unable to flush world chunks",error); }
                }
            }, states);
            bridge.heartbeat();
        } catch (Exception error) { throw new IllegalStateException("Unable to start the 1.12.2 bridge", error); }
        getServer().getScheduler().runTaskTimer(this, () -> {
            try { bridge.heartbeat(); } catch (Exception error) { getLogger().warning(error.toString()); }
        }, 20L, 20L);
        getServer().getScheduler().runTaskTimer(this, () -> {
            try { bridge.poll(); lastError = null; }
            catch (Exception error) {
                String message = error.toString();
                if (!message.equals(lastError)) getLogger().warning(message);
                lastError = message;
            }
        }, 1L, 2L);
        getLogger().info("TerraWeave 1.12.2 bridge bound to " + world.getName());
    }

    @Override public void onDisable() {
        if (bridge == null) return;
        try { bridge.stop(); } catch (Exception error) { getLogger().warning(error.toString()); }
    }
}
