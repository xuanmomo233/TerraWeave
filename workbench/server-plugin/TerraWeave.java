import org.bukkit.*;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.block.Chest;
import org.bukkit.block.Sign;
import org.bukkit.block.TileState;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.ArmorStand;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.util.EulerAngle;
import org.bukkit.plugin.java.JavaPlugin;
import com.google.gson.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.security.MessageDigest;
import java.util.*;

public final class TerraWeave extends JavaPlugin {
    private final Gson gson = new GsonBuilder().serializeNulls().create();
    private Path root, requests, responses, receipts, intents;
    private World world;
    private BridgePlatform platform;
    private FoliaRegions regions;
    private ServerChunkSave chunkSave;
    private java.util.concurrent.ScheduledExecutorService worker;
    private PaperBlockEntityCodec entityCodec;
    public void onEnable() {
        try {
            root = getDataFolder().toPath();
            requests = root.resolve("requests"); responses = root.resolve("responses");
            receipts = root.resolve("receipts"); intents = root.resolve("intents");
            Files.createDirectories(requests); Files.createDirectories(responses);
            Files.createDirectories(receipts); Files.createDirectories(intents);
            String name = getServer().getWorlds().get(0).getName();
            world = Bukkit.getWorld(name);
            platform = new BridgePlatform();
            try { entityCodec = PaperBlockEntityCodec.detect(platform); }
            catch (ReflectiveOperationException unavailable) {
                getLogger().warning("Exact block entity restore is unavailable: " + unavailable);
            }
            if (entityCodec != null) {
                try { entityCodec.detectNativeItems(platform); }
                catch (ReflectiveOperationException unavailable) {
                    getLogger().warning("Exact template item decoding is unavailable: " + unavailable);
                }
            }
            if (FoliaRegions.available()) {
                regions = new FoliaRegions(this,world);
                worker = java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
                worker.scheduleWithFixedDelay(this::poll,50,100,java.util.concurrent.TimeUnit.MILLISECONDS);
                regions.heartbeat(this::heartbeat);
            } else {
                try { chunkSave=ServerChunkSave.detect(world); }
                catch(ReflectiveOperationException unavailable) {
                    getLogger().warning("Explicit chunk flush is unavailable: "+unavailable);
                }
                getServer().getScheduler().runTaskTimer(this, this::poll, 1L, 2L);
                getServer().getScheduler().runTaskTimer(this, this::heartbeat, 1L, 20L);
            }
            getLogger().info("Persistent map workbench ready: " + world.getName());
        } catch (Exception e) { throw new RuntimeException(e); }
    }
    public void onDisable() {
        if (worker != null) worker.shutdownNow();
        try { Files.deleteIfExists(root.resolve("heartbeat.json")); } catch (Exception ignored) {}
    }
    private void atomic(Path target, Object value) throws Exception {
        Path pending = target.resolveSibling(target.getFileName() + ".pending");
        Files.writeString(pending, gson.toJson(value), StandardCharsets.UTF_8);
        try (FileChannel file = FileChannel.open(pending, StandardOpenOption.WRITE)) { file.force(true); }
        Files.move(pending, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
    private JsonObject identity() {
        JsonObject r = new JsonObject();
        r.addProperty("pid", ProcessHandle.current().pid()); r.addProperty("world", world.getName());
        r.addProperty("world_uuid", world.getUID().toString()); r.addProperty("minecraft", platform.version());
        r.addProperty("data_version", platform.dataVersion());
        r.addProperty("server_platform", platform.name());
        r.addProperty("server_build", Bukkit.getVersion());
        r.addProperty("region_threaded", regions != null);
        r.addProperty("sign_payload", platform.hasAdventureSigns() || entityCodec != null && entityCodec.supportsSigns() ? 1 : 0);
        r.addProperty("block_entity_payload", entityCodec == null ? 0 : 1);
        r.addProperty("template_details", entityCodec != null
            && (platform.hasAdventureSigns() || entityCodec.supportsSigns()) && platform.supportsTemplateItem() ? 1 : 0);
        r.addProperty("at_ms", System.currentTimeMillis()); r.addProperty("server_root", getServer().getWorldContainer().getAbsolutePath());
        return r;
    }
    private void heartbeat() { try { atomic(root.resolve("heartbeat.json"), identity()); } catch (Exception e) { getLogger().warning(e.toString()); } }
    private int[] bounds(JsonElement value) {
        if (value == null || !value.isJsonArray() || value.getAsJsonArray().size() != 6) throw new IllegalArgumentException("Six integer bounds required");
        int[] b = new int[6];
        for (int i=0;i<6;i++) { double n=value.getAsJsonArray().get(i).getAsDouble(); if (!Double.isFinite(n)||n!=Math.rint(n)||Math.abs(n)>30000000) throw new IllegalArgumentException("Invalid coordinate"); b[i]=(int)n; }
        long volume=1;
        for (int i=0;i<3;i++) { if (b[i]>b[i+3]) throw new IllegalArgumentException("Reversed bounds"); volume=Math.multiplyExact(volume,(long)b[i+3]-b[i]+1); }
        if (b[1]<world.getMinHeight()||b[4]>=world.getMaxHeight()||volume>147456) throw new IllegalArgumentException("Region exceeds world height or 147456 positions");
        return b;
    }
    private JsonObject snapshot(int[] b) {return snapshot(b,false);}
    private JsonObject snapshot(int[] b,boolean generatedOnly) {
        JsonObject r=identity(), blocks=new JsonObject(); JsonArray blockEntities=new JsonArray();
        Set<String> unknown=new HashSet<>();
        if(generatedOnly)for(int z=Math.floorDiv(b[2],16);z<=Math.floorDiv(b[5],16);z++)for(int x=Math.floorDiv(b[0],16);x<=Math.floorDiv(b[3],16);x++)if(!world.isChunkGenerated(x,z))unknown.add(x+","+z);
        r.addProperty("schema",1); r.addProperty("uuid",world.getUID().toString()); r.add("bounds",gson.toJsonTree(b));
        for(int y=b[1];y<=b[4];y++) for(int z=b[2];z<=b[5];z++) for(int x=b[0];x<=b[3];x++) {
            if(unknown.contains(Math.floorDiv(x,16)+","+Math.floorDiv(z,16)))continue;
            Block block=world.getBlockAt(x,y,z); blocks.addProperty(x+","+y+","+z,block.getBlockData().getAsString());
            if(block.getState() instanceof TileState)blockEntities.add(gson.toJsonTree(new int[]{x,y,z}));
        }
        r.add("blocks",blocks); r.addProperty("block_entity_count",blockEntities.size());r.add("block_entity_positions",blockEntities);r.add("unknown_chunks",gson.toJsonTree(unknown));
        r.addProperty("source",platform.hasAdventureSigns()?"live_paper_main_thread":"live_bukkit_main_thread"); return r;
    }
    private record Edit(int x,int y,int z,BlockData data,String before,JsonElement beforeEntity,JsonElement afterEntity) {}

    private void restoreSign(BlockState state, JsonElement payload) throws Exception {
        if (payload.isJsonNull()) return;
        if (!(state instanceof Sign sign)) throw new IllegalArgumentException("Sign payload requires a sign block");
        JsonObject data = payload.getAsJsonObject();
        if (platform.hasAdventureSigns()) PaperSignCodec.restore(sign,data);
        else if (entityCodec != null && entityCodec.supportsSigns()) entityCodec.restoreTemplateSign(sign,data);
        else throw new IllegalArgumentException("Exact template sign restore is unavailable on this server");
    }
    private boolean reversibleEntity(BlockState state) {
        return state instanceof Sign && platform.hasAdventureSigns() || entityCodec != null && entityCodec.supports(state);
    }
    private JsonElement captureEntity(BlockState state) throws Exception {
        if (state instanceof Sign sign && platform.hasAdventureSigns()) return PaperSignCodec.capture(sign);
        return entityCodec != null ? entityCodec.capture(state) : JsonNull.INSTANCE;
    }
    private static boolean nativePayload(JsonElement payload) {
        return payload != null && payload.isJsonObject() && payload.getAsJsonObject().has("codec");
    }
    private boolean sameEntity(JsonElement actual, JsonElement expected) throws Exception {
        if (actual.equals(expected)) return true;
        return entityCodec != null && nativePayload(actual) && nativePayload(expected)
            && entityCodec.equivalent(actual,expected);
    }
    private void restoreEntity(BlockState state, JsonElement payload) throws Exception {
        if (nativePayload(payload)) {
            if (entityCodec == null) throw new IllegalArgumentException("Exact block entity codec unavailable");
            entityCodec.restore(state,payload);
        } else restoreSign(state,payload);
    }
    private static boolean templatePayload(JsonElement payload) {
        return payload != null && payload.isJsonObject() &&
            (payload.getAsJsonObject().has("template_items") || payload.getAsJsonObject().has("template_sign"));
    }
    private ItemStack templateItem(JsonObject item) throws Exception {
        String encoded = item.get("nbt").getAsString();
        if (encoded.length() > 1_000_000) throw new IllegalArgumentException("Template item is too large");
        ItemStack stack = platform.readTemplateItem(Base64.getDecoder().decode(encoded));
        if (stack.getType().isAir() || stack.getAmount() <= 0) throw new IllegalArgumentException("Invalid template item");
        return stack;
    }
    private void restoreTemplate(BlockState state, JsonObject payload) throws Exception {
        if (payload.has("template_sign")) {
            restoreSign(state, payload.get("template_sign"));
            return;
        }
        if (!(state instanceof Chest chest) || entityCodec == null) throw new IllegalArgumentException("Exact chest restore is unavailable");
        var inventory = chest.getSnapshotInventory();
        inventory.clear();
        Set<Integer> used = new HashSet<>();
        for (JsonElement entry : payload.getAsJsonArray("template_items")) {
            JsonObject item = entry.getAsJsonObject();
            int slot = item.get("slot").getAsInt();
            if (slot < 0 || slot >= inventory.getSize() || !used.add(slot)) throw new IllegalArgumentException("Invalid template chest slot");
            inventory.setItem(slot, templateItem(item));
        }
    }
    private static JsonElement entityField(JsonObject data, String phase) {
        return data.has(phase+"_entity") ? data.get(phase+"_entity") : data.get(phase+"_sign");
    }
    private JsonObject execute(JsonObject q, String id, String digest) throws Exception {
        if (regions == null) return executeLocal(q,id,digest);
        String action=q.get("action").getAsString();
        if (action.equals("read_blocks") || action.equals("read_block_entities") || action.equals("surface_samples")) {
            JsonArray input=q.getAsJsonArray("positions");
            int limit=action.equals("read_blocks")?16384:action.equals("surface_samples")?512:128;
            if(input==null||input.size()>limit)throw new IllegalArgumentException("Invalid positions");
            boolean surface=action.equals("surface_samples");
            JsonObject result=identity(), values=new JsonObject();
            JsonArray missing=new JsonArray(), samples=new JsonArray();
            Map<JsonElement,JsonElement> byPosition=new HashMap<>();
            String field=action.equals("read_blocks")?"blocks":"entities";
            if(surface)result.add("samples",samples);else{result.add(field,values);result.add("unknown",missing);}
            regions.visit(input.asList(), p->{
                JsonArray pos=p.getAsJsonArray();
                if(pos.size()!=(surface?2:3))throw new IllegalArgumentException("Invalid coordinate");
                int x=pos.get(0).getAsInt(),z=pos.get(surface?1:2).getAsInt();
                int y=surface?world.getMinHeight():pos.get(1).getAsInt();
                bounds(gson.toJsonTree(new int[]{x,y,z,x,y,z}));
                return FoliaRegions.Chunk.at(x,z);
            },(group,exists)->{
                if(!exists){
                    for(JsonElement p:group)if(surface){
                        JsonObject sample=new JsonObject();sample.add("x",p.getAsJsonArray().get(0));sample.add("z",p.getAsJsonArray().get(1));byPosition.put(p,sample);
                    }else missing.add(p);
                    return;
                }
                JsonArray positions=new JsonArray();group.forEach(positions::add);
                JsonObject sub=new JsonObject();sub.addProperty("action",action);sub.add("positions",positions);
                JsonObject response=executeLocal(sub,id,digest);
                if(surface){
                    JsonArray part=response.getAsJsonArray("samples");
                    for(int i=0;i<group.size();i++)byPosition.put(group.get(i),part.get(i));
                }
                else response.getAsJsonObject(field).entrySet().forEach(e->values.add(e.getKey(),e.getValue()));
            },false);
            if(surface)for(JsonElement position:input)samples.add(byPosition.get(position));
            return result;
        }
        if(action.equals("stop")){
            regions.stopServer();
            return identity();
        }
        if(!Set.of("apply_blocks","fill","status","normalize").contains(action))
            throw new IllegalArgumentException("Unsupported Folia operation: "+action);
        if(q.has("physics")&&q.get("physics").getAsBoolean())
            throw new IllegalArgumentException("Folia bridge supports block writes without physics");
        return executeLocal(q,id,digest);
    }
    private JsonObject executeLocal(JsonObject q, String id, String digest) throws Exception {
        String action=q.get("action").getAsString();
        if(action.equals("status"))return identity();
        if(action.equals("surface_samples")){
            JsonArray positions=q.getAsJsonArray("positions"),samples=new JsonArray();if(positions==null||positions.size()>512)throw new IllegalArgumentException("Maximum 512 surface points");
            for(JsonElement e:positions){JsonArray p=e.getAsJsonArray();int x=p.get(0).getAsInt(),z=p.get(1).getAsInt();JsonObject s=new JsonObject();s.addProperty("x",x);s.addProperty("z",z);if(world.isChunkGenerated(Math.floorDiv(x,16),Math.floorDiv(z,16))){int y=world.getHighestBlockYAt(x,z,HeightMap.WORLD_SURFACE);s.addProperty("y",y);s.addProperty("state",y<world.getMinHeight()?"minecraft:air":world.getBlockAt(x,y,z).getBlockData().getAsString());}samples.add(s);}JsonObject r=identity();r.add("samples",samples);return r;
        }
        if(action.equals("read_blocks")){
            JsonArray positions=q.getAsJsonArray("positions");if(positions==null||positions.size()>16384)throw new IllegalArgumentException("Maximum 16384 positions");JsonObject blocks=new JsonObject();JsonArray unknown=new JsonArray();
            for(JsonElement e:positions){int[] p=gson.fromJson(e,int[].class);if(p.length!=3)throw new IllegalArgumentException("Three coordinates required");bounds(gson.toJsonTree(new int[]{p[0],p[1],p[2],p[0],p[1],p[2]}));String key=p[0]+","+p[1]+","+p[2];if(!world.isChunkGenerated(Math.floorDiv(p[0],16),Math.floorDiv(p[2],16))){unknown.add(key);continue;}blocks.addProperty(key,world.getBlockAt(p[0],p[1],p[2]).getBlockData().getAsString());}JsonObject r=identity();r.add("blocks",blocks);r.add("unknown",unknown);return r;
        }
        if(action.equals("read_block_entities")){
            JsonArray input=q.getAsJsonArray("positions");
            if(input==null||input.size()>128)throw new IllegalArgumentException("Maximum 128 block entities");
            JsonObject entities=new JsonObject();
            for(JsonElement item:input){
                int[] p=gson.fromJson(item,int[].class);
                if(p.length!=3)throw new IllegalArgumentException("Three coordinates required");
                bounds(gson.toJsonTree(new int[]{p[0],p[1],p[2],p[0],p[1],p[2]}));
                if(!world.isChunkGenerated(Math.floorDiv(p[0],16),Math.floorDiv(p[2],16)))continue;
                BlockState state=world.getBlockAt(p[0],p[1],p[2]).getState();
                JsonObject entry=new JsonObject();
                entry.addProperty("state",state.getBlockData().getAsString());
                entry.addProperty("snapshot_available",!(state instanceof TileState)||reversibleEntity(state));
                entry.add("payload",captureEntity(state));
                entities.add(p[0]+","+p[1]+","+p[2],entry);
            }
            JsonObject result=identity();
            result.add("entities",entities);
            return result;
        }
        if(action.equals("normalize")){
            JsonArray input=q.getAsJsonArray("states"),states=new JsonArray();
            if(input==null||input.size()>512)throw new IllegalArgumentException("Maximum 512 unique block states");
            for(JsonElement state:input)states.add(Bukkit.createBlockData(state.getAsString()).getAsString());
            JsonObject r=identity();r.add("states",states);return r;
        }
        if(action.equals("snapshot"))return snapshot(bounds(q.get("bounds")),q.has("generated_only")&&q.get("generated_only").getAsBoolean());
        if(action.equals("save")){saveWorld();JsonObject r=identity();r.addProperty("saved",true);return r;}
        if(action.equals("stop")){world.save();getServer().getScheduler().runTaskLater(this,()->Bukkit.shutdown(),2L);JsonObject r=identity();r.addProperty("stopping",true);return r;}
        List<Edit> edits=new ArrayList<>();
        if(action.equals("fill")) {
            int[] b=bounds(q.get("bounds")); BlockData data=Bukkit.createBlockData(q.get("state").getAsString());
            for(int y=b[1];y<=b[4];y++)for(int z=b[2];z<=b[5];z++)for(int x=b[0];x<=b[3];x++)edits.add(new Edit(x,y,z,data,null,null,null));
        } else if(action.equals("apply_blocks")) {
            JsonArray input=q.getAsJsonArray("blocks"); if(input==null||input.size()>16384)throw new IllegalArgumentException("Maximum 16384 block edits per call");
            Set<String> seen=new HashSet<>();
            for(JsonElement item:input){JsonObject e=item.getAsJsonObject();int x=e.get("x").getAsInt(),y=e.get("y").getAsInt(),z=e.get("z").getAsInt();
                bounds(gson.toJsonTree(new int[]{x,y,z,x,y,z}));if(!seen.add(x+","+y+","+z))throw new IllegalArgumentException("Duplicate edit coordinate");
                edits.add(new Edit(x,y,z,Bukkit.createBlockData(e.get("state").getAsString()),e.has("before")?Bukkit.createBlockData(e.get("before").getAsString()).getAsString():null,entityField(e,"before"),entityField(e,"after")));}
        } else throw new IllegalArgumentException("Unknown workbench operation");
        return applyEdits(q, edits, id, digest);
    }

    private JsonObject conflict(int x, int y, int z, String actual, String expected) {
        JsonObject result = new JsonObject();
        result.addProperty("coordinate", x+","+y+","+z);
        result.addProperty("actual", actual);
        result.addProperty("expected", expected);
        return result;
    }

    private JsonObject applyEdits(JsonObject q, List<Edit> edits, String id, String digest) throws Exception {
        Path intentFile = intents.resolve(id);
        boolean physics = q.has("physics") && q.get("physics").getAsBoolean();
        boolean journal = q.has("durable") && q.get("durable").getAsBoolean();
        if (journal && physics) throw new IllegalArgumentException("Durable writes require physics=false");
        List<StandEdit> stands = readStandEdits(q,journal);
        JsonObject intent;
        if (journal && Files.exists(intentFile)) {
            intent = JsonParser.parseString(Files.readString(intentFile, StandardCharsets.UTF_8)).getAsJsonObject();
            if (!digest.equals(intent.get("request_hash").getAsString())) throw new IllegalArgumentException("Journal request identity changed");
        } else {
            intent = new JsonObject();
            JsonArray planned = new JsonArray(), conflicts = new JsonArray();
            class Counts { boolean undoable = !physics; int already; }
            Counts counts = new Counts();
            FoliaRegions.Work<Edit> prepare = (group,generated) -> {
                Map<String, BlockState> defaults = new HashMap<>();
                for (Edit edit : group) {
                    if (!generated || journal && !world.isChunkGenerated(Math.floorDiv(edit.x,16), Math.floorDiv(edit.z,16))) {
                        conflicts.add(conflict(edit.x,edit.y,edit.z,"unknown_chunk",edit.before));
                        continue;
                    }
                    Block block = world.getBlockAt(edit.x,edit.y,edit.z);
                    String before = block.getBlockData().getAsString(), after = edit.data.getAsString();
                    BlockState current = block.getState();
                    JsonElement initialEntity = captureEntity(current);
                    boolean template = templatePayload(edit.afterEntity);
                    if (before.equals(after) && !template && (edit.afterEntity == null || sameEntity(initialEntity,edit.afterEntity))) {
                        counts.already++; continue;
                    }
                    if (edit.before != null && !edit.before.equals(before)) {
                        conflicts.add(conflict(edit.x,edit.y,edit.z,before,edit.before));
                        continue;
                    }
                    if (edit.beforeEntity != null && !sameEntity(initialEntity,edit.beforeEntity)) {
                        conflicts.add(conflict(edit.x,edit.y,edit.z,"changed_block_entity_data",before));
                        continue;
                    }
                    BlockState target = defaults.computeIfAbsent(after, ignored -> edit.data.createBlockState());
                    boolean unsupported = (current instanceof TileState && !reversibleEntity(current))
                        || (target instanceof TileState && !reversibleEntity(target));
                    if (journal && unsupported) {
                        conflicts.add(conflict(edit.x,edit.y,edit.z,"unsupported_block_entity",before));
                        continue;
                    }
                    if (unsupported) counts.undoable = false;
                    JsonElement targetEntity;
                    if (edit.afterEntity != null) {
                        BlockState candidate = edit.data.createBlockState();
                        if(template)restoreTemplate(candidate,edit.afterEntity.getAsJsonObject());
                        else restoreEntity(candidate,edit.afterEntity);
                        targetEntity = captureEntity(candidate);
                        if (!template && !sameEntity(targetEntity,edit.afterEntity)) throw new IllegalArgumentException("Invalid block entity payload");
                        if (before.equals(after)&&sameEntity(initialEntity,targetEntity)) {counts.already++;continue;}
                    } else if (current.getType() == target.getType()) targetEntity = initialEntity;
                    else targetEntity = captureEntity(target);
                    JsonObject change = new JsonObject();
                    change.addProperty("x",edit.x); change.addProperty("y",edit.y); change.addProperty("z",edit.z);
                    change.addProperty("before",before); change.addProperty("after",after);
                    if (!initialEntity.isJsonNull() || !targetEntity.isJsonNull()) {
                        change.add("before_entity",initialEntity);
                        change.add("after_entity",targetEntity);
                    }
                    planned.add(change);
                }
            };
            if(regions==null)prepare.run(edits,true);
            else regions.visit(edits,e->FoliaRegions.Chunk.at(e.x,e.z),prepare,false);
            intent.addProperty("request_hash",digest);
            intent.addProperty("already",counts.already);
            intent.addProperty("undoable",counts.undoable);
            intent.add("changes",planned);
            intent.add("conflicts",conflicts);
            if(q.has("armor_stands")) intent.add("armor_stands",q.getAsJsonArray("armor_stands"));
            if (journal) atomic(intentFile,intent);
        }

        JsonArray applied = new JsonArray(), conflicts = intent.getAsJsonArray("conflicts").deepCopy();
        FoliaRegions.Work<JsonElement> commit = (group,generated) -> {
            for (JsonElement element : group) {
                JsonObject change = element.getAsJsonObject();
                int x=change.get("x").getAsInt(),y=change.get("y").getAsInt(),z=change.get("z").getAsInt();
                if(!generated){conflicts.add(conflict(x,y,z,"unknown_chunk",change.get("before").getAsString()));continue;}
                Block block=world.getBlockAt(x,y,z);
                String before=change.get("before").getAsString(), after=change.get("after").getAsString();
                String now=block.getBlockData().getAsString();
                JsonElement target = entityField(change,"after");
                if (target != null) {
                    BlockState current = block.getState();
                    JsonElement actual = captureEntity(current), expected = entityField(change,"before");
                    if (!(now.equals(after) && sameEntity(actual,target))) {
                        if (!now.equals(before) || !sameEntity(actual,expected)) {
                            conflicts.add(conflict(x,y,z,"changed_block_entity_data",before));
                            continue;
                        }
                        try {
                            applyEntity(block,current,Bukkit.createBlockData(after),target,physics);
                        } catch (Exception failure) {
                            // Restore the captured pre-state before yielding to other server tasks.
                            try { applyEntity(block,block.getState(),Bukkit.createBlockData(before),expected,physics); }
                            catch (Exception recovery) { failure.addSuppressed(recovery); }
                            throw failure;
                        }
                    }
                } else if (now.equals(before)) block.setBlockData(Bukkit.createBlockData(after),physics);
                else if (!now.equals(after)) {
                    conflicts.add(conflict(x,y,z,now,before));
                    continue;
                }
                if (target==null && block.getState() instanceof TileState) intent.addProperty("undoable",false);
                JsonObject delta=change.deepCopy();
                delta.addProperty("after", block.getBlockData().getAsString());
                applied.add(delta);
            }
        };
        List<JsonElement> changes=intent.getAsJsonArray("changes").asList();
        if(regions==null)commit.run(changes,true);
        else regions.visit(changes,e->FoliaRegions.Chunk.at(e.getAsJsonObject().get("x").getAsInt(),e.getAsJsonObject().get("z").getAsInt()),commit,true);
        JsonArray appliedStands=new JsonArray();
        if(!stands.isEmpty()){
            Set<String> checkedRemovals=new HashSet<>();
            if(intent.has("checked_stand_removals"))
                for(JsonElement key:intent.getAsJsonArray("checked_stand_removals"))checkedRemovals.add(key.getAsString());
            FoliaRegions.Work<StandEdit> commitStands=(group,generated)->{
                for(StandEdit edit:group)
                    if(applyStand(edit,generated,conflicts,checkedRemovals,intent,intentFile))appliedStands.add(edit.payload);
            };
            if(regions==null)commitStands.run(stands,true);
            else regions.visit(stands,StandEdit::chunk,commitStands,true);
        }
        if(regions==null)saveWorld();
        JsonObject result=identity();
        result.addProperty("changed",applied.size());
        result.addProperty("already",intent.get("already").getAsInt());
        result.add("conflicts",conflicts); result.add("changes",applied);
        if(intent.has("armor_stands"))result.add("stand_changes",appliedStands);
        result.add("undoable",intent.get("undoable")); result.addProperty("physics",physics);
        return result;
    }

    private void saveWorld() throws ReflectiveOperationException {
        world.save();
        if(chunkSave!=null)chunkSave.flush();
    }

    private record StandData(Location location, boolean small, boolean arms, boolean base, boolean visible,
                             boolean marker, boolean gravity, Map<String,EulerAngle> pose, Map<EquipmentSlot,ItemStack> items) {}
    private record StandEdit(JsonObject payload, String id, StandData before, StandData after) {
        Location anchor() { return (after==null?before:after).location; }
        FoliaRegions.Chunk chunk() { return FoliaRegions.Chunk.at(anchor().getBlockX(),anchor().getBlockZ()); }
    }

    private List<StandEdit> readStandEdits(JsonObject q, boolean journal) throws Exception {
        if(!q.has("armor_stands")) return List.of();
        if(!journal) throw new IllegalArgumentException("Armor stand placement requires durable writes");
        JsonArray input=q.getAsJsonArray("armor_stands");
        if(input.size()>4096) throw new IllegalArgumentException("Too many armor stands");
        List<StandEdit> edits=new ArrayList<>();
        Set<String> keys=new HashSet<>();
        for(JsonElement item:input){
            JsonObject edit=item.getAsJsonObject();
            String key=edit.get("stand_id").getAsString();
            if(!key.matches("[a-f0-9]{32}")||!keys.add(key)) throw new IllegalArgumentException("Invalid armor stand ID");
            StandData before=readStand(edit.get("before_stand")),after=readStand(edit.get("after_stand"));
            if(before==null&&after==null) continue;
            if(regions!=null&&before!=null&&after!=null&&before.location.distanceSquared(after.location)>1e-6)
                throw new IllegalArgumentException("Folia armor stand relocation requires separate placement and removal IDs");
            edits.add(new StandEdit(edit,key,before,after));
        }
        return edits;
    }
    private static final String[] STAND_PARTS={"Head","Body","LeftArm","RightArm","LeftLeg","RightLeg"};
    private static final Map<String,EulerAngle> DEFAULT_POSE=Map.of(
        "Head",EulerAngle.ZERO,"Body",EulerAngle.ZERO,
        "LeftArm",new EulerAngle(Math.toRadians(-10),0,Math.toRadians(-10)),
        "RightArm",new EulerAngle(Math.toRadians(-15),0,Math.toRadians(10)),
        "LeftLeg",new EulerAngle(Math.toRadians(-1),0,Math.toRadians(-1)),
        "RightLeg",new EulerAngle(Math.toRadians(1),0,Math.toRadians(1)));
    private static final Map<String,EquipmentSlot> STAND_SLOTS=Map.of("mainhand",EquipmentSlot.HAND,"offhand",EquipmentSlot.OFF_HAND,
        "head",EquipmentSlot.HEAD,"chest",EquipmentSlot.CHEST,"legs",EquipmentSlot.LEGS,"feet",EquipmentSlot.FEET);
    private static double component(JsonArray array,int index) {
        double n=array.get(index).getAsDouble();
        if(!Double.isFinite(n))throw new IllegalArgumentException("Invalid armor stand coordinates or pose");
        return n;
    }
    private StandData readStand(JsonElement data) throws Exception {
        if(data.isJsonNull())return null;
        JsonObject d=data.getAsJsonObject();
        JsonArray pos=d.getAsJsonArray("position"),rot=d.getAsJsonArray("rotation");
        double x=component(pos,0),y=component(pos,1),z=component(pos,2);
        if(Math.abs(x)>30000000||Math.abs(z)>30000000||y<world.getMinHeight()||y>=world.getMaxHeight())
            throw new IllegalArgumentException("Armor stand is outside this dimension");
        Location at=new Location(world,x,y,z,(float)(component(rot,0)%360),(float)(component(rot,1)%360));
        Map<String,EulerAngle> pose=new HashMap<>();
        var angles=d.getAsJsonObject("pose");
        for(String part:STAND_PARTS)if(angles.has(part)){
            JsonArray a=angles.getAsJsonArray(part);
            pose.put(part,new EulerAngle(Math.toRadians(component(a,0)%360),Math.toRadians(component(a,1)%360),Math.toRadians(component(a,2)%360)));
        }
        Map<EquipmentSlot,ItemStack> items=new EnumMap<>(EquipmentSlot.class);
        var equipment=d.getAsJsonObject("equipment");
        for(var entry:equipment.entrySet()){
            EquipmentSlot slot=STAND_SLOTS.get(entry.getKey());
            if(slot==null)throw new IllegalArgumentException("Unknown armor stand slot");
            items.put(slot,templateItem(entry.getValue().getAsJsonObject()));
        }
        return new StandData(at,d.get("small").getAsBoolean(),d.get("arms").getAsBoolean(),!d.get("no_base").getAsBoolean(),
            !d.get("invisible").getAsBoolean(),d.get("marker").getAsBoolean(),!d.get("no_gravity").getAsBoolean(),pose,items);
    }
    private static boolean sameAngle(double a,double b){return Math.abs(Math.IEEEremainder(a-b,2*Math.PI))<1e-5;}
    private boolean standMatches(ArmorStand stand,StandData data){
        if(stand==null||data==null)return stand==null&&data==null;
        Location at=stand.getLocation();
        if(at.distanceSquared(data.location)>1e-6||!sameAngle(Math.toRadians(at.getYaw()),Math.toRadians(data.location.getYaw()))||
            !sameAngle(Math.toRadians(at.getPitch()),Math.toRadians(data.location.getPitch()))||
            stand.isSmall()!=data.small||stand.hasArms()!=data.arms||stand.hasBasePlate()!=data.base||
            stand.isVisible()!=data.visible||stand.isMarker()!=data.marker||stand.hasGravity()!=data.gravity)return false;
        var angles=Map.of("Head",stand.getHeadPose(),"Body",stand.getBodyPose(),"LeftArm",stand.getLeftArmPose(),
            "RightArm",stand.getRightArmPose(),"LeftLeg",stand.getLeftLegPose(),"RightLeg",stand.getRightLegPose());
        for(String part:STAND_PARTS){
            EulerAngle a=angles.get(part),b=data.pose.getOrDefault(part,DEFAULT_POSE.get(part));
            if(!sameAngle(a.getX(),b.getX())||!sameAngle(a.getY(),b.getY())||!sameAngle(a.getZ(),b.getZ()))return false;
        }
        for(EquipmentSlot slot:STAND_SLOTS.values()){
            ItemStack actual=stand.getEquipment().getItem(slot);
            if(!Objects.equals(actual==null||actual.getType().isAir()?null:actual,data.items.get(slot)))return false;
        }
        return true;
    }
    private void configureStand(ArmorStand stand,StandData data) {
        stand.setRotation(data.location.getYaw(),data.location.getPitch());
        stand.setSmall(data.small);stand.setArms(data.arms);stand.setBasePlate(data.base);
        stand.setVisible(data.visible);stand.setMarker(data.marker);stand.setGravity(data.gravity);
        stand.setHeadPose(data.pose.getOrDefault("Head",DEFAULT_POSE.get("Head")));
        stand.setBodyPose(data.pose.getOrDefault("Body",DEFAULT_POSE.get("Body")));
        stand.setLeftArmPose(data.pose.getOrDefault("LeftArm",DEFAULT_POSE.get("LeftArm")));
        stand.setRightArmPose(data.pose.getOrDefault("RightArm",DEFAULT_POSE.get("RightArm")));
        stand.setLeftLegPose(data.pose.getOrDefault("LeftLeg",DEFAULT_POSE.get("LeftLeg")));
        stand.setRightLegPose(data.pose.getOrDefault("RightLeg",DEFAULT_POSE.get("RightLeg")));
        for(EquipmentSlot slot:STAND_SLOTS.values())stand.getEquipment().setItem(slot,data.items.get(slot));
    }
    private boolean applyStand(StandEdit edit,boolean generated,JsonArray conflicts,Set<String> checkedRemovals,
                               JsonObject intent,Path intentFile) throws Exception {
        StandData before=edit.before,after=edit.after;
        Location at=edit.anchor();
        int cx=at.getBlockX()>>4,cz=at.getBlockZ()>>4;
        if(!generated||!world.isChunkGenerated(cx,cz)){
            conflicts.add(conflict(at.getBlockX(),at.getBlockY(),at.getBlockZ(),"unknown_chunk","armor_stand"));
            return false;
        }
        var local=world.getChunkAt(cx,cz).getEntities();
        NamespacedKey tag=new NamespacedKey(this,"template_stand");
        String id=edit.id;
        var candidates=regions==null?world.getEntitiesByClass(ArmorStand.class).stream()
                :Arrays.stream(local).filter(ArmorStand.class::isInstance).map(ArmorStand.class::cast);
        ArmorStand existing=candidates
            .filter(e->id.equals(e.getPersistentDataContainer().get(tag,PersistentDataType.STRING))).findFirst().orElse(null);
        if(regions!=null&&existing==null&&before!=null){
            // A stand missing from its anchor chunk may have been moved. Only
            // acknowledge a missing removal after this request checked the stand.
            if(after==null&&checkedRemovals.contains(id))return true;
            conflicts.add(conflict(at.getBlockX(),at.getBlockY(),at.getBlockZ(),"missing_or_moved_armor_stand",id));
            return false;
        }
        if(standMatches(existing,after))return true;
        if(!standMatches(existing,before)){
            conflicts.add(conflict(at.getBlockX(),at.getBlockY(),at.getBlockZ(),"changed_armor_stand",id));
            return false;
        }
        if(after==null){
            if(regions!=null&&checkedRemovals.add(id)){
                intent.add("checked_stand_removals",gson.toJsonTree(checkedRemovals));
                atomic(intentFile,intent);
            }
            existing.remove();
        }
        else if(existing==null)world.spawn(at,ArmorStand.class,stand->{
            configureStand(stand,after);
            stand.getPersistentDataContainer().set(tag,PersistentDataType.STRING,id);
        });
        else configureStand(existing,after);
        return true;
    }

    private void applyEntity(Block block, BlockState current, BlockData next, JsonElement payload, boolean physics) throws Exception {
        if (current.getType()!=next.getMaterial()) PaperBlockEntityCodec.clearBeforeReplacement(current);
        if (!block.getBlockData().equals(next)) block.setBlockData(next,physics);
        if (!payload.isJsonNull()) {
            BlockState placed = block.getState();
            restoreEntity(placed,payload);
            if (!placed.update(false,false) || !sameEntity(captureEntity(block.getState()),payload))
                throw new IllegalStateException("Block entity payload verification failed");
        }
    }

    private Path firstRequest(String pattern) throws Exception {
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(requests,pattern)) {
            for (Path file : stream) {
                if (file.getFileName().toString().matches("[a-f0-9-]{36}\\.json(?:\\.processing)?")) return file;
            }
        }
        return null;
    }

    private void poll() {
        try {
            Path processing=firstRequest("*.json.processing");
            if (processing==null) {
                Path incoming=firstRequest("*.json");
                if (incoming==null) return;
                processing=incoming.resolveSibling(incoming.getFileName()+".processing");
                Files.move(incoming,processing,StandardCopyOption.ATOMIC_MOVE);
            }
            String filename=processing.getFileName().toString(),id=filename.substring(0,filename.length()-".processing".length());
            Path intent=intents.resolve(id), receipt=receipts.resolve(id);
            if (Files.exists(receipt)) {
                Files.deleteIfExists(intent);
                Files.delete(processing);
                return;
            }
            boolean journal=false;
            JsonObject result=new JsonObject();
            try {
                if(Files.size(processing)>4_000_000)throw new IllegalArgumentException("Request too large");
                byte[] bytes=Files.readAllBytes(processing);
                String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
                JsonObject q=JsonParser.parseString(new String(bytes,StandardCharsets.UTF_8)).getAsJsonObject();
                journal=q.has("durable")&&q.get("durable").getAsBoolean();
                result.addProperty("request_hash",digest);
                if(q.has("world_uuid")&&!q.get("world_uuid").getAsString().equals(world.getUID().toString()))throw new IllegalArgumentException("World identity changed");
                if(q.has("minecraft")&&!q.get("minecraft").getAsString().equals(platform.version()))
                    throw new IllegalArgumentException("Design Minecraft version differs from the target server");
                result.add("result",execute(q,id,digest));
                result.addProperty("ok",true);
                if(regions==null)heartbeat();
            } catch(Exception error) {
                // A prepared operation may have reached the world before the
                // failure. Retain it and reconcile its actual cells on retry.
                if(journal&&Files.exists(intent))throw error;
                result.addProperty("ok",false);
                result.addProperty("error",error.toString());
            }
            atomic(journal?receipt:responses.resolve(id),result);
            if(journal)Files.deleteIfExists(intent);
            Files.delete(processing);
        } catch(Exception error){getLogger().warning(error.toString());}
    }
}
