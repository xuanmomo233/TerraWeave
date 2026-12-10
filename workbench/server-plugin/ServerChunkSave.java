import java.lang.reflect.Method;
import java.util.Arrays;
import org.bukkit.World;

/** Flushes the vanilla chunk cache where Bukkit's world save only queues I/O. */
record ServerChunkSave(Object cache, Method save) {
    static ServerChunkSave detect(World world) throws ReflectiveOperationException {
        Object level=world.getClass().getMethod("getHandle").invoke(world);
        Class<?> cacheType=BridgePlatform.minecraftClass("net.minecraft.server.level","ServerChunkCache","ChunkProviderServer");
        Method getter=BridgePlatform.method(level.getClass(),"getChunkSource");
        if(getter==null) getter=BridgePlatform.method(level.getClass(),"m_7726_");
        if(getter==null){
            var matches=Arrays.stream(level.getClass().getMethods())
                .filter(method->method.getParameterCount()==0&&method.getReturnType()==cacheType).toList();
            if(matches.size()!=1)throw new NoSuchMethodException("World chunk cache getter");
            getter=matches.get(0);
        }
        Method flush=BridgePlatform.firstMethod(cacheType,void.class,new String[]{"save","m_8419_","a"},boolean.class);
        return new ServerChunkSave(getter.invoke(level),flush);
    }

    void flush() throws ReflectiveOperationException {
        save.invoke(cache,true);
    }
}
