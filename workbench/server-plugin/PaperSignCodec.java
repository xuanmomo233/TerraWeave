import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.util.Base64;
import net.kyori.adventure.text.serializer.gson.GsonComponentSerializer;
import org.bukkit.DyeColor;
import org.bukkit.NamespacedKey;
import org.bukkit.block.Sign;
import org.bukkit.block.sign.Side;
import org.bukkit.block.sign.SignSide;

/** Optional Paper adapter. Plain Bukkit servers never load this class. */
final class PaperSignCodec {
    static JsonElement capture(Sign sign) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("waxed",sign.isWaxed());
        for (Side side : Side.values()) {
            SignSide surface = sign.getSide(side);
            JsonObject data = new JsonObject();
            JsonArray lines = new JsonArray();
            for (int i=0;i<4;i++) lines.add(GsonComponentSerializer.gson().serialize(surface.line(i)));
            data.add("lines",lines);
            data.addProperty("color",surface.getColor().name());
            data.addProperty("glowing",surface.isGlowingText());
            payload.add(side.name(),data);
        }
        var persistent = sign.getPersistentDataContainer();
        if (!persistent.isEmpty()) payload.addProperty("persistent",Base64.getEncoder().encodeToString(persistent.serializeToBytes()));
        return payload;
    }

    static void restore(Sign sign, JsonObject data) throws IOException {
        sign.setWaxed(data.get("waxed").getAsBoolean());
        for (Side side : Side.values()) {
            JsonObject surface = data.getAsJsonObject(side.name());
            JsonArray lines = surface.getAsJsonArray("lines");
            if (lines.size() != 4) throw new IllegalArgumentException("Expected four sign lines");
            SignSide target = sign.getSide(side);
            for (int i=0;i<4;i++) target.line(i,GsonComponentSerializer.gson().deserialize(lines.get(i).getAsString()));
            target.setColor(DyeColor.valueOf(surface.get("color").getAsString()));
            target.setGlowingText(surface.get("glowing").getAsBoolean());
        }
        var persistent = sign.getPersistentDataContainer();
        for (NamespacedKey key : persistent.getKeys()) persistent.remove(key);
        if (data.has("persistent")) persistent.readFromBytes(Base64.getDecoder().decode(data.get("persistent").getAsString()));
    }
}
