import java.io.*;
import java.lang.reflect.*;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.bukkit.Bukkit;
import org.bukkit.block.sign.SignSide;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataContainer;

final class BridgePlatform {
    private final String version, name;
    private final int dataVersion;
    private final boolean adventureSigns;
    private final Method paperItemReader, unsafeItemReader;
    private NativeItems nativeItems;

    BridgePlatform() {
        name = Bukkit.getName();
        var versionPrefix = Pattern.compile("^(\\d+\\.\\d+(?:\\.\\d+)?)(?:-|$)").matcher(Bukkit.getBukkitVersion());
        if (!versionPrefix.find()) throw new IllegalStateException("Cannot identify Minecraft version from " + Bukkit.getBukkitVersion());
        version = versionPrefix.group(1);
        dataVersion = Bukkit.getUnsafe().getDataVersion();
        adventureSigns = method(SignSide.class,"line",int.class) != null
            && method(PersistentDataContainer.class,"serializeToBytes") != null
            && method(PersistentDataContainer.class,"readFromBytes",byte[].class) != null;
        paperItemReader = method(ItemStack.class,"deserializeBytes",byte[].class);
        unsafeItemReader = method(Bukkit.getUnsafe().getClass(),"deserializeItem",byte[].class);
    }

    String version() { return version; }
    String name() { return name; }
    int dataVersion() { return dataVersion; }
    boolean hasAdventureSigns() { return adventureSigns; }
    boolean supportsTemplateSign() { return adventureSigns || dataVersion < 4325; }
    boolean supportsTemplateItem() { return paperItemReader != null || nativeItems != null; }

    static Method method(Class<?> owner, String name, Class<?>... parameters) {
        try { return owner.getMethod(name,parameters); }
        catch (NoSuchMethodException unavailable) { return null; }
    }

    static Method firstMethod(Class<?> owner, Class<?> returnType, String[] names, Class<?>... parameters) throws NoSuchMethodException {
        for (String name : names) {
            Method method = method(owner,name,parameters);
            if (method != null && method.getReturnType() == returnType) return method;
        }
        throw new NoSuchMethodException(owner.getName()+"."+String.join("/",names));
    }

    static Class<?> minecraftClass(String namespace, String mapped, String legacy) throws ClassNotFoundException {
        try { return Class.forName(namespace+"."+mapped); }
        catch (ClassNotFoundException missing) { return Class.forName(namespace+"."+legacy); }
    }

    void detectNativeItems(Class<?> compound, String craft) throws ReflectiveOperationException {
        if (paperItemReader == null) nativeItems = new NativeItems(compound,craft);
    }

    ItemStack readTemplateItem(byte[] compressed) throws Exception {
        if (paperItemReader != null) return (ItemStack) paperItemReader.invoke(null,(Object) compressed);
        if (nativeItems == null) throw new IllegalArgumentException("Exact template item decoding is unavailable on this server");
        // Bound expansion before handing off to the older server's NBT reader.
        final int maxBytes = 2_000_000;
        byte[] nbt;
        try (var gzip = new GZIPInputStream(new ByteArrayInputStream(compressed))) {
            nbt = gzip.readNBytes(maxBytes+1);
        }
        if (nbt.length > maxBytes) throw new IllegalArgumentException("Template item NBT exceeds the size limit");
        Object tag=nativeItems.readTag(nbt);
        int source=nativeItems.dataVersion(tag);
        if(source<=0||source>dataVersion)throw new IllegalArgumentException("Invalid template item data version "+source);
        if(source!=dataVersion){
            if(unsafeItemReader==null)
                throw new IllegalArgumentException("This server requires template items from data version "+dataVersion+"; received "+source);
            return (ItemStack) unsafeItemReader.invoke(Bukkit.getUnsafe(),(Object)compressed);
        }
        return nativeItems.read(tag);
    }

    private record NativeItems(Method reader, Constructor<?> limitConstructor, Method limitFactory,
                               Method version, Method item, Method asBukkit, Method registry) {
        NativeItems(Class<?> compound, String craft) throws ReflectiveOperationException {
            this(findReader(compound),findLimitConstructor(compound),findLimitFactory(compound),
                firstMethod(compound,int.class,new String[]{"getInt","m_128451_","h"},String.class),
                findItemReader(compound,craft),findBukkitCopy(craft),findRegistry());
        }

        private static Method findReader(Class<?> compound) throws ReflectiveOperationException {
            Class<?> io = minecraftClass(compound.getPackageName(),"NbtIo","NBTCompressedStreamTools");
            Method result = firstMethod(io,compound,new String[]{"read","m_128930_","m_128934_","a"},DataInput.class,limiter(compound));
            if (!Modifier.isStatic(result.getModifiers())) throw new NoSuchMethodException("No binary NBT reader");
            return result;
        }

        private static Class<?> limiter(Class<?> compound) throws ClassNotFoundException {
            return minecraftClass(compound.getPackageName(),"NbtAccounter","NBTReadLimiter");
        }

        private static Constructor<?> findLimitConstructor(Class<?> compound) throws ClassNotFoundException {
            try { return limiter(compound).getConstructor(long.class); }
            catch (NoSuchMethodException modern) { return null; }
        }

        private static Method findLimitFactory(Class<?> compound) throws ReflectiveOperationException {
            if(findLimitConstructor(compound)!=null)return null;
            Class<?> limiter=limiter(compound);
            Method factory=firstMethod(limiter,limiter,new String[]{"create","a"},long.class);
            if(!Modifier.isStatic(factory.getModifiers()))throw new NoSuchMethodException("No bounded NBT limiter");
            return factory;
        }

        private static Class<?> nativeItemType() throws ClassNotFoundException {
            return Class.forName("net.minecraft.world.item.ItemStack");
        }

        private static Method findRegistry() throws ReflectiveOperationException {
            Method accessor=method(Bukkit.getServer().getClass(),"getServer");
            if(accessor==null)return null;
            Object server=accessor.invoke(Bukkit.getServer());
            for(String name:new String[]{"registryAccess","m_206579_"}) {
                Method getter=method(server.getClass(),name);
                if(getter!=null)return getter;
            }
            return null;
        }

        private static Method findItemReader(Class<?> compound,String craft) throws ReflectiveOperationException {
            Class<?> type = nativeItemType();
            try {
                Method legacy = firstMethod(type,type,new String[]{"of","m_41712_","a"},compound);
                if (Modifier.isStatic(legacy.getModifiers())) return legacy;
            } catch (NoSuchMethodException ignored) {}
            Method access=findRegistry();
            if(access!=null)for(Method candidate:type.getMethods()){
                Class<?>[] p=candidate.getParameterTypes();
                if(Modifier.isStatic(candidate.getModifiers())&&candidate.getReturnType()==type&&p.length==2&&
                   p[0].isAssignableFrom(access.getReturnType())&&p[1]==compound&&
                   (candidate.getName().equals("parseOptional")||candidate.getName().equals("a")))return candidate;
            }
            throw new NoSuchMethodException("No native ItemStack decoder on "+craft);
        }

        private static Method findBukkitCopy(String craft) throws ReflectiveOperationException {
            return Class.forName(craft+".inventory.CraftItemStack").getMethod("asBukkitCopy",nativeItemType());
        }

        Object readTag(byte[] data) throws ReflectiveOperationException {
            long maxAllocatedBytes=8_000_000;
            Object limit=limitConstructor!=null?limitConstructor.newInstance(maxAllocatedBytes):limitFactory.invoke(null,maxAllocatedBytes);
            return reader.invoke(null,new DataInputStream(new ByteArrayInputStream(data)),limit);
        }

        int dataVersion(Object tag) throws ReflectiveOperationException {
            return (int) version.invoke(tag,"DataVersion");
        }

        ItemStack read(Object tag) throws ReflectiveOperationException {
            Object nativeStack;
            if(item.getParameterCount()==1)nativeStack=item.invoke(null,tag);
            else {
                Object server=method(Bukkit.getServer().getClass(),"getServer").invoke(Bukkit.getServer());
                nativeStack=item.invoke(null,registry.invoke(server),tag);
            }
            return (ItemStack) asBukkit.invoke(null,nativeStack);
        }
    }
}
