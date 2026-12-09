package terraweave.legacy;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

public final class LegacyBridgeFixture {
    public static void main(String[] args) throws Exception {
        Path root = Paths.get(args[0]);
        Files.createDirectories(root);
        Map<Integer, Integer> blocks = new HashMap<>();
        blocks.put(1, 9 * 16);
        blocks.put(2, 54 * 16 + 2);
        blocks.put(3, 5 * 16);
        Path cells = root.resolve("current.json");
        boolean[] failSaveOnce = {true};
        LegacyBridge.WorldAccess world = new LegacyBridge.WorldAccess() {
            @Override public String name() { return "legacy-test"; }
            @Override public String uuid() { return "11f4f3d9-ae3c-4c69-b348-0ef063efdb51"; }
            @Override public int read(int x, int y, int z) { return x < 16 ? blocks.getOrDefault(x, 0) : -1; }
            @Override public boolean write(int x, int y, int z, int raw) { blocks.put(x, raw); return true; }
            @Override public void save() {
                try { Files.write(cells, new com.google.gson.Gson().toJson(blocks).getBytes(StandardCharsets.UTF_8)); }
                catch (IOException error) { throw new IllegalStateException(error); }
                if (failSaveOnce[0]) { failSaveOnce[0] = false; throw new IllegalStateException("test resume after save failure"); }
            }
        };
        LegacyStates states = new LegacyStates(LegacyBridgeFixture.class.getResourceAsStream("/legacy-states.json"));
        LegacyBridge bridge = new LegacyBridge(root, world, states);
        bridge.heartbeat();
        long start = System.currentTimeMillis();
        while (System.currentTimeMillis() - start < 30000 && !Files.exists(root.resolve("stop"))) {
            try { bridge.poll(); }
            catch (IllegalStateException error) {
                if (!"test resume after save failure".equals(error.getMessage())) throw error;
                Files.createFile(root.resolve("save-failed"));
            }
            Thread.sleep(30);
        }
        bridge.stop();
    }
}
