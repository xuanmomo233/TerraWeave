import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Locale;
import org.bukkit.Bukkit;
import org.bukkit.block.Banner;
import org.bukkit.block.Barrel;
import org.bukkit.block.BlockState;
import org.bukkit.block.Chest;
import org.bukkit.block.Container;
import org.bukkit.block.ShulkerBox;
import org.bukkit.block.Sign;
import org.bukkit.block.sign.Side;

/** Uses the CraftBukkit snapshot and NBT parser of the running game. */
final class PaperBlockEntityCodec {
    private final String id;
    private final Class<?> compound;
    private final String craft;
    private final boolean nativeTextComponents;
    private final NativeSignSides signSides;
    private final Method save, parse, remove, get, put;
    private final SnapshotLoader load;

    private interface SnapshotLoader {
        void apply(BlockState state, Object tag) throws ReflectiveOperationException;
    }

    static PaperBlockEntityCodec detect(BridgePlatform platform) throws ReflectiveOperationException {
        return new PaperBlockEntityCodec(platform);
    }

    private PaperBlockEntityCodec(BridgePlatform platform) throws ReflectiveOperationException {
        craft = Bukkit.getServer().getClass().getPackageName();
        nativeTextComponents=platform.dataVersion()>=4325;
        Class<?> wrapper = Class.forName(craft + ".block.CraftBlockEntityState");
        // Retain the protocol identifier used by existing journals.
        id = "paper-" + platform.version() + "-snbt";
        save = wrapper.getMethod("getSnapshotNBT");
        compound = save.getReturnType();
        Class<?> parser = BridgePlatform.minecraftClass(compound.getPackageName(),"TagParser","MojangsonParser");
        Class<?> tag = BridgePlatform.minecraftClass(compound.getPackageName(),"Tag","NBTBase");
        Method remover=BridgePlatform.method(compound,"remove",String.class);
        if(remover==null)remover=BridgePlatform.method(compound,"m_128473_",String.class);
        remove=remover!=null?remover:compound.getMethod("r",String.class);
        get = BridgePlatform.firstMethod(compound,tag,new String[]{"get","m_128423_","c","a"},String.class);
        signSides = platform.hasAdventureSigns() ? null : NativeSignSides.detect(wrapper,craft);
        put = signSides != null ? BridgePlatform.firstMethod(compound,tag,new String[]{"put","m_128365_","a"},String.class,tag) : null;
        parse = findParser(parser, compound);
        load = snapshotLoader(wrapper, compound, craft);
    }

    void detectNativeItems(BridgePlatform platform) throws ReflectiveOperationException {
        platform.detectNativeItems(compound,craft);
    }

    private static Method findParser(Class<?> parser, Class<?> compound) throws ReflectiveOperationException {
        for (String name : new String[]{"parseCompoundFully","parseTag","m_129359_","a"}) {
            try {
                Method found = parser.getMethod(name,String.class);
                if (Modifier.isStatic(found.getModifiers()) && found.getReturnType() == compound) return found;
            } catch (NoSuchMethodException ignored) {}
        }
        throw new NoSuchMethodException("No compound SNBT parser on " + parser.getName());
    }

    private static SnapshotLoader snapshotLoader(Class<?> wrapper, Class<?> compound, String craft)
        throws ReflectiveOperationException {
        try {
            Method loader = wrapper.getMethod("loadData",compound);
            return (state,tag) -> loader.invoke(state,tag);
        } catch (NoSuchMethodException ignored) {}

        Method snapshot = wrapper.getDeclaredMethod("getSnapshot");
        snapshot.setAccessible(true);
        Class<?> entity = snapshot.getReturnType();
        Method sync = wrapper.getDeclaredMethod("load",entity);
        sync.setAccessible(true);
        try {
            Method loader = BridgePlatform.firstMethod(entity,void.class,new String[]{"load","m_142466_","a"},compound);
            return (state,tag) -> {
                Object snapshotEntity = snapshot.invoke(state);
                loader.invoke(snapshotEntity,tag);
                sync.invoke(state,snapshotEntity);
            };
        } catch (NoSuchMethodException ignored) {}
        for (Method method : entity.getMethods()) {
            Class<?>[] params = method.getParameterTypes();
            if (!(method.getName().equals("loadWithComponents") || method.getName().equals("c")) ||
                method.getReturnType()!=void.class || params.length != 2 || params[0] != compound) continue;
            Method registry = Class.forName(craft+".CraftRegistry").getMethod("getMinecraftRegistry");
            return (state,tag) -> {
                Object snapshotEntity = snapshot.invoke(state);
                method.invoke(snapshotEntity,tag,registry.invoke(null));
                sync.invoke(state,snapshotEntity);
            };
        }
        throw new NoSuchMethodException("No block entity snapshot loader on "+Bukkit.getName());
    }

    boolean supports(BlockState state) {
        return state instanceof Chest || state instanceof Barrel || state instanceof ShulkerBox || state instanceof Banner
            || supportsSigns() && state instanceof Sign;
    }

    boolean supportsSigns() { return signSides != null; }

    private record NativeSignSides(Method snapshot, Method getText, Object front, Object back,
                                   Field text, Field lines, Field originalLines) {
        static NativeSignSides detect(Class<?> wrapper,String craft) {
            try {
                Class<?> side=Class.forName(craft+".block.sign.CraftSignSide");
                Field text=side.getDeclaredField("signText");
                Field lines=side.getDeclaredField("lines");
                Field original=side.getDeclaredField("originalLines");
                if(lines.getType()!=String[].class||original.getType()!=String[].class)return null;
                Class<?> entity=BridgePlatform.minecraftClass("net.minecraft.world.level.block.entity","SignBlockEntity","TileEntitySign");
                Method getter=null;
                Object front=true,back=false;
                for(Method candidate:entity.getMethods()) {
                    if(candidate.getReturnType()!=text.getType()||candidate.getParameterCount()!=1||
                        Modifier.isStatic(candidate.getModifiers()))continue;
                    Class<?> slot=candidate.getParameterTypes()[0];
                    if(slot!=boolean.class){
                        if(!slot.isEnum()||!candidate.getName().equals("getText"))continue;
                        front=slot.getField("FRONT").get(null);
                        back=slot.getField("BACK").get(null);
                    }
                    if(getter!=null)return null;
                    getter=candidate;
                }
                if(getter==null)return null;
                Method snapshot=wrapper.getDeclaredMethod("getSnapshot");
                snapshot.setAccessible(true);
                text.setAccessible(true);
                lines.setAccessible(true);
                original.setAccessible(true);
                return new NativeSignSides(snapshot,getter,front,back,text,lines,original);
            } catch(ReflectiveOperationException|RuntimeException unsupported) {
                return null;
            }
        }

        void refresh(Sign sign) throws ReflectiveOperationException {
            Object entity=snapshot.invoke(sign);
            for(Side side:Side.values()){
                Object wrapper=sign.getSide(side);
                text.set(wrapper,getText.invoke(entity,side==Side.FRONT?front:back));
                lines.set(wrapper,null);
                originalLines.set(wrapper,null);
            }
        }
    }

    void restoreTemplateSign(Sign sign, JsonObject payload) throws ReflectiveOperationException {
        if (!supportsSigns()) throw new IllegalArgumentException("This server has no native sign adapter");
        if (payload.has("persistent"))
            throw new IllegalArgumentException("Paper sign persistent data requires a Paper bridge");
        Object current = save.invoke(sign);
        String waxed = payload.get("waxed").getAsBoolean() ? "1b" : "0b";
        Object changes = parse.invoke(null,"{is_waxed:"+waxed+",front_text:"+signSide(payload.getAsJsonObject("FRONT"))
            +",back_text:"+signSide(payload.getAsJsonObject("BACK"))+"}");
        for (String key : new String[]{"is_waxed","front_text","back_text"}) put.invoke(current,key,get.invoke(changes,key));
        load.apply(sign,current);
        signSides.refresh(sign);
    }

    private String signSide(JsonObject side) {
        JsonArray lines = side.getAsJsonArray("lines");
        if(lines.size()!=4)throw new IllegalArgumentException("Expected four sign lines");
        JsonArray messages = new JsonArray();
        for (JsonElement line : lines) {
            String text = line.getAsString();
            JsonElement component = com.google.gson.JsonParser.parseString(text);
            if (component.isJsonNull() || component.isJsonPrimitive() && !component.getAsJsonPrimitive().isString())
                throw new IllegalArgumentException("Invalid sign text component");
            if(nativeTextComponents)messages.add(component);
            else messages.add(text);
        }
        String color = org.bukkit.DyeColor.valueOf(side.get("color").getAsString()).name().toLowerCase(Locale.ROOT);
        return "{messages:"+messages+",color:\""+color+"\",has_glowing_text:"
            +(side.get("glowing").getAsBoolean() ? "1b" : "0b")+"}";
    }

    JsonElement capture(BlockState state) throws ReflectiveOperationException {
        if (!supports(state)) return JsonNull.INSTANCE;
        Object tag = save.invoke(state);
        for (String key : new String[]{"x","y","z"}) remove.invoke(tag,key);
        JsonObject payload = new JsonObject();
        payload.addProperty("codec",id);
        payload.addProperty("snbt",tag.toString());
        return payload;
    }

    private Object parseTag(JsonElement payload) throws ReflectiveOperationException {
        JsonObject value = payload.getAsJsonObject();
        if (!id.equals(value.get("codec").getAsString())) throw new IllegalArgumentException("Incompatible block entity codec");
        String snbt = value.get("snbt").getAsString();
        if (snbt.length() > 1_000_000) throw new IllegalArgumentException("Block entity payload exceeds size limit");
        return parse.invoke(null,snbt);
    }

    boolean equivalent(JsonElement a, JsonElement b) throws ReflectiveOperationException {
        if (a.equals(b)) return true;
        if (!a.isJsonObject() || !b.isJsonObject()) return false;
        return parseTag(a).equals(parseTag(b));
    }

    void restore(BlockState state, JsonElement payload) throws ReflectiveOperationException {
        if (!supports(state)) throw new IllegalArgumentException("Block entity type does not support this payload");
        Object tag = parseTag(payload);
        Object desired = get.invoke(tag,"id");
        if (desired == null || !desired.equals(get.invoke(save.invoke(state),"id")))
            throw new IllegalArgumentException("NBT block entity ID does not match the destination");
        for (String key : new String[]{"x","y","z"}) remove.invoke(tag,key);
        load.apply(state,tag);
        if (state instanceof Sign sign) signSides.refresh(sign);
    }

    static void clearBeforeReplacement(BlockState state) {
        if (!(state instanceof Container container)) return;
        if (state instanceof Chest chest) chest.getBlockInventory().clear();
        else container.getInventory().clear();
    }
}
