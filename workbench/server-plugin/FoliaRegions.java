import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.function.Function;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.plugin.Plugin;

/** Used only on region-threaded servers. Only the bridge I/O worker waits for region tasks. */
final class FoliaRegions {
    record Chunk(int x, int z) {
        static Chunk at(int x, int z) { return new Chunk(x >> 4, z >> 4); }
    }
    interface Work<T> { void run(List<T> values, boolean generated) throws Exception; }
    private final Plugin plugin;
    private final World world;
    private final Object holders;
    private final Method lookup, save, flush;

    static boolean available() {
        try { Class.forName("io.papermc.paper.threadedregions.RegionizedServer"); return true; }
        catch (ClassNotFoundException absent) { return false; }
    }

    FoliaRegions(Plugin plugin, World world) throws ReflectiveOperationException {
        this.plugin = plugin;
        this.world = world;
        Object handle = world.getClass().getMethod("getHandle").invoke(world);
        Object scheduler = handle.getClass().getField("chunkTaskScheduler").get(handle);
        holders = scheduler.getClass().getField("chunkHolderManager").get(scheduler);
        lookup = holders.getClass().getMethod("getChunkHolder", int.class, int.class);
        save = lookup.getReturnType().getMethod("save", boolean.class, boolean.class);
        flush = Class.forName("io.papermc.paper.chunk.system.io.RegionFileIOThread").getMethod("flush");
    }

    void heartbeat(Runnable task) {
        Bukkit.getGlobalRegionScheduler().runAtFixedRate(plugin, tick -> task.run(), 1, 20);
    }

    void stopServer() {
        Bukkit.getGlobalRegionScheduler().runDelayed(plugin, tick -> Bukkit.shutdown(), 2);
    }

    <T> void visit(List<T> values, Function<T,Chunk> locate, Work<T> work, boolean persist) throws Exception {
        var groups = new LinkedHashMap<Chunk,List<T>>();
        for (T value : values) groups.computeIfAbsent(locate.apply(value), ignored -> new ArrayList<>()).add(value);
        for (var entry : groups.entrySet()) {
            Chunk chunk = entry.getKey();
            if (world.getChunkAtAsync(chunk.x, chunk.z, false).get() == null) {
                work.run(entry.getValue(), false);
                continue;
            }
            var finished = new CompletableFuture<Void>();
            Bukkit.getRegionScheduler().execute(plugin, world, chunk.x, chunk.z, () -> {
                try {
                    if (!plugin.isEnabled()) throw new IllegalStateException("Bridge disabled");
                    work.run(entry.getValue(), true);
                    if (persist) save.invoke(lookup.invoke(holders, chunk.x, chunk.z), false, false);
                    finished.complete(null);
                } catch (Throwable failure) { finished.completeExceptionally(failure); }
            });
            try { finished.get(); }
            catch (ExecutionException failed) {
                if (failed.getCause() instanceof Exception cause) throw cause;
                throw failed;
            }
        }
        if (persist) flush.invoke(null);
    }
}
