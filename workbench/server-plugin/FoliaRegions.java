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
    private final Object level;
    private final Object holders;
    private final Method lookup, save, flush;
    private final boolean moonrise;

    static boolean available() {
        try { Class.forName("io.papermc.paper.threadedregions.RegionizedServer"); return true; }
        catch (ClassNotFoundException absent) { return false; }
    }

    FoliaRegions(Plugin plugin, World world) throws ReflectiveOperationException {
        this.plugin = plugin;
        this.world = world;
        level = world.getClass().getMethod("getHandle").invoke(world);
        Method schedulerGetter=BridgePlatform.method(level.getClass(),"moonrise$getChunkTaskScheduler");
        moonrise=schedulerGetter!=null;
        Object scheduler=moonrise?schedulerGetter.invoke(level):level.getClass().getField("chunkTaskScheduler").get(level);
        holders = scheduler.getClass().getField("chunkHolderManager").get(scheduler);
        lookup = holders.getClass().getMethod("getChunkHolder", int.class, int.class);
        Class<?> holder=lookup.getReturnType();
        Method twoArguments=BridgePlatform.method(holder,"save",boolean.class,boolean.class);
        save=twoArguments!=null?twoArguments:holder.getMethod("save",boolean.class);
        if(moonrise){
            flush=Class.forName("ca.spottedleaf.moonrise.patches.chunk_system.io.MoonriseRegionFileIO")
                .getMethod("flush",level.getClass());
        }else{
            flush=Class.forName("io.papermc.paper.chunk.system.io.RegionFileIOThread").getMethod("flush");
        }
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
                    if (persist) {
                        Object holder=lookup.invoke(holders,chunk.x,chunk.z);
                        if(save.getParameterCount()==1)save.invoke(holder,false);
                        else save.invoke(holder,false,false);
                    }
                    finished.complete(null);
                } catch (Throwable failure) { finished.completeExceptionally(failure); }
            });
            try { finished.get(); }
            catch (ExecutionException failed) {
                if (failed.getCause() instanceof Exception cause) throw cause;
                throw failed;
            }
        }
        if (persist) {
            if(moonrise)flush.invoke(null,level);
            else flush.invoke(null);
        }
    }
}
