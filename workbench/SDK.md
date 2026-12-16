# TerraWeave 桌面开发包

将整个 ZIP 解压至可写目录，双击第一层的「织境工坊.exe」。便携开发包与安装版均内置 Node.js，缺少 WebView2 时通过微软官方安装程序补齐。安装版支持 English、简体中文和自选安装目录。

桌面和 Codex 在启动时默认恢复最近使用的前台工程。需要固定 Codex 的工作目标时设置 `TERRAWEAVE_STATE`。后台截图保留桌面的工程选择。

在「文件 → 世界存档来源」选择 Java 版存档根目录或含 `.mca` 的目录，再选主世界、下界或末地。首次进入三维会从本机资源或 Mojang 获取对应存档版本的原版模型和纹理。规划和预览写入本地 `project-state/workbench`，可用 `TERRAWEAVE_STATE` 指定独立工程目录。

## 插件与 MCP 使用指南

推荐将大部分已启用的工具和插件交由 AI 通过 MCP 调用。提供工程、规划或草稿目标，让 AI 读取现状、执行任务并返回可验收的预览。[插件清单和操作示例](../docs/releases/v1.2.0.md#插件清单)

打开草稿后，在「草稿修改 → 导入建筑模板」选择 WorldEdit 的 `.schem`（Sponge v1–v3）、旧版 Alpha `.schematic` 或 Litematica 的 `.litematic`（v4–v7）。输入模板原点的世界坐标，多区域模板会保留相对位置。默认跳过空气，可勾选用空气清除方块。整次导入可在草稿内撤销。

MCP 调用 `import_building_template`，传入已有的 `draft_id`、文件 `path`、`origin: [x, y, z]`，可选 `include_air` 和 `preview`。草稿和导出方案保留盔甲架的姿势、装备、箱子物品和告示牌文字。结果的 `template` 字段记录导入数量和跳过的其它实体或方块实体数量。应用此类方案需要新版 Paper 桥接，目标游戏版本也需要能读取模板物品数据。

先安装并启用与模组 ID 对应的工坊插件，再通过「视图 → 渲染设置 → 打开模组文件夹」把模组及依赖 JAR 放入 `assets/mods`。扫描后在列表启用所需资源并保存。插件安装和启用状态全局共享，资源加载顺序保存在当前工程。MCP 可用 `render_settings` 查询模组目录和启用的适配，用 `load_mod_assets` 扫描并刷新已启用的资源，传入 `scan_only: true` 可只检查文件。用 `set_resource_packs` 应用新的资源顺序。

适配包的 `kind` 是 `mod_render`。`namespaces` 只填一个模组命名空间，插件 `id` 为 `mod_` 加该命名空间。标准 JSON 模型可只用清单注册。专用适配可提供打包为 ESM 的 `renderer` 和 `server` 模块，分别导出 `hooks` 对象用于预览和存档解析。可参考 `plugins-src/mods` 中的适配。用 `npm run build:plugins` 生成独立包，安装包和便携程序都无需内置这些适配。

Macaw’s Windows、Macaw’s Roofs、Twigs、Beautify!、Decorative Blocks 和 Create Deco 的 1.20.1 方块资源可由工坊读取。Create Deco 的标牌使用 Create 模型。Beautify! 吊盆和画框按保存的植物、图案与朝向属性选择模型。

Rechiseled 的 Fusion 连纹根据存档中的邻块绘制，支持其使用的分片、完整、简单、横向和纵向贴图。FramedBlocks 读取单、双伪装材质以及存档中的可调厚度和折叠偏移。Every Compat 使用基础模组几何与对应木材资源，缺少成品贴图时保留原贴图的透明轮廓并使用木种调色板。

Supplementaries 的书堆会读取保存的书目和朝向，罐子会读取物品和流体数量，木框会读取其中的方块。将 Moonlight、Farmer’s Delight 等依赖的 JAR 放入同一个模组文件夹并重新扫描，工坊会从已启用的 JAR 查找流体定义、模型及贴图。

黑板会按存档呈现 16×16 的彩色粉笔图案和发光状态。花箱按各个槽位里的物品查找植物模型，适配墙挂、落地和吊挂。Snowy Spirit 等联动植物的贴图来自对应模组 JAR。

路标按上下两块牌各自保存的文字、木材、角度和左右指向绘制。挂旗按绳段方向读取颜色和空槽，保留各段的位置。联动木材优先使用专用路标贴图，也可从对应的依赖 JAR 读取木板材质。

布告栏按存档页码显示书页，地图像素从同一存档的 `data/map_<id>.dat` 读取。存档缺少对应地图文件时只显示布告栏底板。物品架和展示台使用存档里的物品及方块朝向，模型和贴图从当前工程启用的资源读取。

Supplementaries 的静态预览也覆盖风箱、泡泡、加农炮、末影人头、弹簧发射器、地球仪和雕像等方块。时钟指针以存档时间为准，沙漏、旗帜和弹簧部件读取各自的存档状态。联动蜡烛和吊灯继续从 `assets/mods` 中对应的依赖 JAR 获取贴图。

旧联动贴图也可由工坊读取，包括 Cave Enhancements 的观测蜡烛、Decorative Blocks Abnormals 的末影吊灯和 Harmony 的发光吊灯。将这些资源放在工坊自己的 `assets/mods` 中扫描。它们的游戏版本以各模组发布页为准。

工坊读取 Supplementaries 笼子和罐子的 `MobHolder` / `BucketHolder`，保留生物种类、已支持的皮肤变体和容器内位置。常见原版生物使用独立模型与原版贴图。已启用模组若提供可识别的 GeckoLib 几何、贴图和数值动画关键帧，工坊可读取这些资源。新增资源目录需要在渲染设置中重新扫描。缺少可读取模型时保留容器，`get_scene_view` 的 `render_stats.saved_visuals.missing_captive_models` 会列出附近未显示的生物 ID。旗帜、绳上挂旗、风向标、地球仪、时钟、泡泡和罐中船的活动部件单独更新变换。

| 组件 | 用途 | 运行位置 |
| --- | --- | --- |
| `map_workbench` | 读存档、管理规划、截图、编辑草稿及导出方案 | 织境工坊所在电脑 |
| `world_writer` | 提交导出方案、查看回执、续接、撤销和重做 | 能直接读写 `plugins/TerraWeave` 的主机 |
| TerraWeave 插件 | 核对目标世界和现有方块，再在服务端执行写入 | 目标 Bukkit 系服务端，按下文选择桥接 |

日常离线工作配置 `map_workbench` 即可。需要把方案写入目标服时，再配置 `world_writer` 并安装插件。

### 安装 TerraWeave 插件

1. 停止目标服，在 `plugins` 中用新版 `TerraWeave.jar` 替换旧 JAR，保留已有的 `plugins/TerraWeave` 数据目录。不同核心共用同一安装包。[下载现代写入桥接 1.7.0](https://github.com/xuanmomo233/TerraWeave/releases/download/plugin-v1.7.0/TerraWeave.jar)
2. 启动目标服。确认服务端日志显示 `Persistent map workbench ready`，且 `plugins/TerraWeave/heartbeat.json` 持续更新。插件绑定服务端启动时的第一个已加载世界，心跳文件中的 `world`、`world_uuid` 和 `minecraft` 可用于核对目标。
3. 用织境工坊打开目标服的存档或其副本。副本应保留世界身份文件。新版 Paper 的主世界身份在 `dimensions/minecraft/overworld/data/paper/metadata.dat`，旧版使用 `uid.dat`。已有工程曾按 `local-` 标识记录规划时，工坊会从该工程关联的存档读取 Paper UUID，导出时填入方案。导出方案的世界 UUID 和游戏版本须与目标服匹配，目标坐标须位于已生成的区块内。

工作台制作和导出草稿只写入工程目录里的方案文件。提交后由目标服务端按其当前 Minecraft 版本写方块和保存区块。升级存档时由游戏服务端负责迁移。

现代桥接在 `heartbeat.json` 中报告 `server_platform`、`minecraft` 和 `data_version`。`sign_payload`、`block_entity_payload`、`template_details` 取值为 1 时分别表示可恢复告示牌、受支持的方块实体和模板细节。读写容器 NBT 时桥接探测实际服务端接口，重复执行或撤销方案时会核对原有数据。1.12.2 使用下文的独立桥接。

Minecraft 1.20.1 实服验收覆盖 Paper 196、Purpur 2062、Mohist 1003、Spigot 3871-Spigot-d2eba2c-3f9263b、CraftBukkit 3871-Bukkit-3f9263b 和 Folia 17。纯 Spigot 和 CraftBukkit 均可能在心跳中报告 `server_platform: CraftBukkit`，通过 `server_build` 区分具体构建。

Folia 按区块分派到所属区域线程，在写入前保存整批意图，再次比对每个目标的方块与 NBT，刷盘后返回回执。实服测试在三个相距数百格的位置写入，读取磁盘区块确认结果，重启后撤销并重做。随后修改一只箱子里的物品，验证重做保留了这份外部编辑并报告冲突。

桥接 1.6.0 在 Folia 1.20.1 build 17 上支持包含盔甲架、箱子和告示牌的模板。在三个区块实测了模板写入、重启后的撤销与重做，并分别验证外部修改过的装备与姿势、箱内物品和告示牌文字会被保留。盔甲架按模板位置分派区域线程。同一个盔甲架编号的修改限于原位置，从模板移动到另一位置会生成新的编号。撤销时发现盔甲架离开所属区块会报告冲突。

Folia 支持定点读取、地表采样、关闭物理更新的写入，以及受支持模板数据的恢复。整区快照和整世界保存请求尚未开放。开发者可设置 `TERRAWEAVE_TEST_SERVER_JAR` 后用已有专用测试服运行 `node tools/test-folia-templates-live.mjs`。

#### 当前源码的实服兼容矩阵

桥接 1.7.0 的写入方案版本表覆盖 Minecraft Java 1.20.1 至 26.4。Folia 运行时选择旧版区域保存或新版 Moonrise 区块接口。Bukkit 系写入完成后刷新磁盘区块，告示牌按对应版本恢复文字组件。实际功能以目标构建和心跳中的能力字段为准。

| 核心 | 现代桥接实测版本 |
| --- | --- |
| Paper | 1.20.1 build 196、1.21.11 build 132、26.4 build 58。1.20.1 和 26.4 另核对盔甲架姿势和装备。 |
| Purpur | 1.21.11 build 2568、26.4 build 2663。 |
| Spigot | 1.21.11 build 4598、26.4 build 4672。26.4 另核对盔甲架姿势和装备。 |
| CraftBukkit | 1.21.11 build 4598、26.4 build 4672。 |
| Mohist | 1.20.2 build 174（Forge 48.1.0）。下载目录列出的 1.21.1、1.21.4 暂无可用的最新构建下载入口。 |
| Folia | 1.20.1 build 17、1.20.2 build 20、1.20.4 build 31、1.20.6 build 6、1.21.4 build 6、1.21.5 build 12、1.21.6 build 6、1.21.8 build 6、1.21.11 build 14、26.1.2 build 8、26.2 build 7、26.3 build 30。1.20.1、1.21.11 和 26.3 另核对盔甲架姿势和装备。 |

矩阵覆盖写入、读盘、撤销、重做和后续方块改动的冲突保护。模板测试还核对箱内物品和双面告示牌。可在已有专用测试服停止后执行 `node tools/test-bridge-versions-live.mjs <Minecraft 版本> <服务端 JAR> <Java 路径> <核心名称> templates`。相同数据版本复用同一验收存档。Paper 系验收配置按版本存放。Paper 系和 Bukkit 系的 26.4 验收存档分别保留。

新版在 `plugins/TerraWeave` 下建立独立的写入记录。已有的 `world_writer` 配置需把 `TERRAWEAVE_WRITE_BRIDGE` 和显式设置的 `TERRAWEAVE_WRITER_STATE` 改为下文的新路径，再在新聊天中确认 MCP 已加载。先前的操作记录可留存备查，新版从新目录读取回执。

### 安装 1.12.2 桥接

1. 把 `TerraWeave-1.12.2.jar` 放入 1.12.2 服务端的 `plugins` 目录。该 JAR 以 Spigot 1.12.2 API 编译，字节码目标为 Java 8。也可在 PowerShell 7 运行 `workbench/tools/build-server-legacy.ps1` 自行构建。[下载 1.12.2 桥接 1.0.1](https://github.com/xuanmomo233/TerraWeave/releases/download/plugin-v1.7.0/TerraWeave-1.12.2.jar)
2. 启动服务端。默认绑定第一个已加载的世界。可在 `plugins/TerraWeaveLegacy/config.yml` 中用 `world` 指定 Bukkit 世界名称，重启后核对 `heartbeat.json` 中的世界名称和 UUID。
3. 把当前源码的 `world_writer` MCP 的 `TERRAWEAVE_WRITE_BRIDGE` 指向服务端的 `plugins/TerraWeaveLegacy`，并用工坊打开该世界的存档。保留服务器存档的 `uid.dat`。从该工程导出方案后，使用 `apply_exported_design` 写入，使用 `undo_world_write` 或 `redo_world_write` 撤销和重做。

桥接把工坊的 1.20.1 格式状态映射到旧服可表示的数字 ID 和元数据，只写入已生成区块。回执记录原始数字 ID 和元数据，供撤销精确恢复。旧版桥接覆盖普通原版方块，箱子、告示牌、其他需恢复 NBT 的方块实体和模板盔甲架会被拒绝或列为冲突。源码版 **1.0.1** 在 Spigot `79a30d7-f4830a1` 和 CraftBukkit `f4830a1` 两个 1.12.2 实服上通过写入、读盘、撤销、重做与冲突保护。测试命令为 `node tools/test-legacy-server-live.mjs <服务端 JAR> <Java 8 路径> <核心名称>`。

### 第三方写入接口

纯 Forge、Fabric 或其他自行维护的服务端桥接可读取导出的方案 JSON，或对接 `world_writer` 的文件协议。将 `TERRAWEAVE_WRITE_BRIDGE` 指向桥接目录，通过 `heartbeat.json` 公告目标世界，在 `requests/<UUID>.json` 接收请求，并在 `receipts/<UUID>.json` 返回回执。执行前核对世界 UUID、Minecraft 版本与原方块状态。自制桥接的支持范围及验证由维护者负责。[文件协议实现](tools/world-writer.mjs)

### Paper 版本兼容

TerraWeave 插件 **1.2.0** 使用同一份 JAR 在 Paper 1.20.1 至 26.3 范围内逐版验收。下表列出实际测试的官方构建及上游渠道。1.20.x 至 1.21.11 使用 Java 21，26.1.1 至 26.3 使用 Java 25。[Paper 下载服务](https://docs.papermc.io/misc/downloads-service/) · [Paper Java 要求](https://docs.papermc.io/paper/getting-started/)

每个通过的构建均在实际 Paper 进程中写入箱子、木桶和旗帜，再执行撤销、重做和二次撤销。测试比较两次恢复得到的完整 SNBT，覆盖物品槽位及数量、物品自定义数据、容器名称、旗帜图案和插件持久数据。另验证重做会保留后来改过内容的箱子。

| Minecraft 版本 | Paper 构建 | 渠道 | 写入、撤销、重做及 NBT |
| --- | ---: | --- | --- |
| 1.20.1 | 196 | STABLE | 通过 |
| 1.20.2 | 318 | STABLE | 通过 |
| 1.20.3 | — | — | 官方源无构建 |
| 1.20.4 | 499 | STABLE | 通过 |
| 1.20.5 | 22 | ALPHA | 通过 |
| 1.20.6 | 151 | STABLE | 通过 |
| 1.21 | 130 | STABLE | 通过 |
| 1.21.1 | 133 | STABLE | 通过 |
| 1.21.2 | — | — | 官方源无构建 |
| 1.21.3 | 83 | STABLE | 通过 |
| 1.21.4 | 232 | STABLE | 通过 |
| 1.21.5 | 114 | ALPHA | 通过 |
| 1.21.6 | 48 | STABLE | 通过 |
| 1.21.7 | 32 | STABLE | 通过 |
| 1.21.8 | 60 | STABLE | 通过 |
| 1.21.9 | 59 | ALPHA | 通过 |
| 1.21.10 | 130 | STABLE | 通过 |
| 1.21.11 | 132 | STABLE | 通过 |
| 26.1 | — | — | 官方源无构建 |
| 26.1.1 | 29 | ALPHA | 通过 |
| 26.1.2 | 74 | STABLE | 通过 |
| 26.2 | 135 | STABLE | 通过 |
| 26.3 | 259 | STABLE | 通过 |

NBT 回执绑定其生成时的 Minecraft 版本。执行恢复时使用与回执一致的版本。服务端心跳的 `block_entity_payload=1` 表示原版容器与旗帜的 NBT 适配器已启用。

### 转换地图建筑版本

1. 在原工程打开建筑草稿，点击「导出方案」取得 JSON。文件记录草稿改过的方块、坐标和原状态，体量取决于建筑改动。
2. 打开目标 Java 版存档关联的工程，选择「文件 → 转换地图建筑版本」。选中原建筑导出文件，点击「检查兼容性」。对待处理的方块指定目标版本的状态，再检查一次。
3. 点击「导出转换结果」。工坊在目标工程的 `exports` 下生成一份新 JSON，包含目标世界标识、版本和目标坐标上的原方块。

转换可使用单机或服务器的 Java 版存档。若要通过工坊的 `world_writer` 把结果写入世界，目标服需要配置对应的写入桥接，并让方案里的世界 UUID 和版本与服务器一致。

支持 1.20.1 到 26.3 的 23 个 Java 正式版。版本表由对应 Mojang 正式服务端的方块报告生成，记录所有方块 ID、合法属性取值和默认状态。已确认的跨版本改名包括 1.20.3 的短草与 1.21.9 的铁链。可保留的属性会一并转换。目标版本新增的属性使用官方默认值。旧版缺少的方块、无法表示的含水或乐器状态，以及苍白之心等无法直接对应的属性，需要明确指定替换状态。[Java 版 1.20.3](https://feedback.minecraft.net/hc/en-us/articles/21968446892173-Minecraft-Java-Edition-1-20-3) · [Java 版 1.21.9](https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-9)

转换针对方块布局。建筑方案格式记录位置和方块状态，容器物品、告示牌文字、实体及整张世界的数据不属于方案。转换不会升级、降级或写入存档。

### 检查整张存档的版本差异

在工坊打开要检查的 Java 版存档，选择「文件 → 检查世界存档版本差异」。选好目标版本后扫描，工坊会在 `exports` 下生成可阅读的 Markdown 和供进一步处理的 JSON。清单包含兼容性问题、出现次数和位置样例，也会标出需要按目标版本复核的 NBT 与数据包。实际改写存档要等替换规则确认后再执行。

「文件」菜单可打开当前工程的导出目录、存档目录和预览图片目录。在「预览图片」里选择某一组后，点「打开所在目录」可直接查看该组文件。

### 配置 Codex

在可信任的 Codex 工程的 `.codex/config.toml` 中加入以下配置。示例使用便携包内的 Node.js，路径按实际安装位置替换。已有同名配置时，编辑原配置块。加载工程配置时可用 `codex mcp list` 检查条目，新聊天中再检查工具是否出现。[Codex MCP 配置说明](https://developers.openai.com/codex/mcp)

```toml
[mcp_servers.map_workbench]
command = 'D:\TerraWeave\runtime\node.exe'
args = ['D:\TerraWeave\tools\creative-workbench.mjs', '--stdio']
cwd = 'D:\TerraWeave'
startup_timeout_sec = 20
tool_timeout_sec = 450

[mcp_servers.map_workbench.env]
TERRAWEAVE_STATE = 'D:\TerraWeave\project-state\workbench'

[mcp_servers.world_writer]
command = 'D:\TerraWeave\runtime\node.exe'
args = ['D:\TerraWeave\tools\writer-mcp.mjs', '--stdio']
cwd = 'D:\TerraWeave'
startup_timeout_sec = 20
tool_timeout_sec = 180
default_tools_approval_mode = 'prompt'

[mcp_servers.world_writer.env]
TERRAWEAVE_WRITE_BRIDGE = 'D:\Paper\plugins\TerraWeave'
TERRAWEAVE_WRITER_STATE = 'D:\Paper\plugins\TerraWeave\writer-state'
```

- 默认为原工程时可沿用示例的 `TERRAWEAVE_STATE`。使用其他工程时，从织境工坊「文件 → 打开工程目录」取得实际工程路径并填入。调用 `map_workbench.workbench_status` 核对存档及所选规划。
- `TERRAWEAVE_WRITE_BRIDGE` 填插件生成 `heartbeat.json` 的目录。写入 MCP 的运行账号需要读取心跳和回执，并能在插件数据目录中创建请求文件。连接后可调用 `world_writer.list_world_writes`，首次返回空列表属于正常情况。该调用只查历史，服务端是否在线仍由心跳确认。
- `TERRAWEAVE_WRITER_STATE` 存放写入与撤销记录。省略时默认为插件数据目录下的 `writer-state`。同一目标世界复用同一个记录目录，测试服和生产服使用各自的记录目录。

### 配置 Claude Code 和 Antigravity

首次接入时，将以下 `mcpServers` 条目合并到 Claude Code 工程的 `.mcp.json`，或 Antigravity 本地客户端的 MCP 配置。将示例中的便携包和工程路径替换为实际路径。连通后，客户端可以直接调用 `get_working_context` 查看绑定的工程和当前规划。

```json
{
  "mcpServers": {
    "map_workbench": {
      "command": "D:/TerraWeave/runtime/node.exe",
      "args": ["D:/TerraWeave/tools/creative-workbench.mjs", "--stdio"],
      "env": {"TERRAWEAVE_STATE": "D:/TerraWeave/project-state/workbench"}
    }
  }
}
```

### 远程 Paper 服务端

远程服务器上准备 Node.js，以及同版本的织境工坊文件。可以将便携开发包解压后把 `tools/`、`minecraft-version.js` 和 `package.json` 传到服务端，保留它们的目录结构。Windows 便携包中的 `node.exe` 用于 Windows 主机。

写入 MCP 可在 Paper 所在主机运行。本机 Codex 可以通过已有的 SSH 连接启动该 STDIO 进程。下例替换同机配置中的整个 `world_writer` 部分，`map_workbench` 仍使用本机配置。先把导出的 JSON 传到服务器，`export_path` 填服务器上该文件的绝对路径。

```toml
[mcp_servers.world_writer]
command = 'ssh'
args = ['-T', '-o', 'BatchMode=yes', 'deploy@paper.example.org',
  'env TERRAWEAVE_WRITE_BRIDGE=/srv/paper/plugins/TerraWeave TERRAWEAVE_WRITER_STATE=/srv/paper/plugins/TerraWeave/writer-state /usr/bin/node /opt/terraweave/tools/writer-mcp.mjs --stdio']
startup_timeout_sec = 25
tool_timeout_sec = 180
default_tools_approval_mode = 'prompt'
```

### ArcartX 静态摆件

1. 在工坊模型库将要投放的摆件设成「静态姿态」，点击「导出 ArcartX 摆件」。导出包 `.twax.zip` 位于工程的 `exports`。通过 `export_arcartx_decorations` 可传 `plan_id` 或 `placement_ids`，只导出选定的静态摆件。
2. 在 Paper 服务器的 `plugins/` 安装 ArcartX 服务端和独立的 `TerraWeaveArcartX.jar`。MCP 接口需要附属插件 1.1.0 或更新版本。从源码构建时，用 PowerShell 7 在 `workbench` 执行 `./tools/build-arcartx-addon.ps1`。[下载 TerraWeaveArcartX.jar](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.2.0/TerraWeaveArcartX.jar)
3. 打开外层包可以取得 `arcartx-resources.zip`。将里面的 `model/` 内容部署到客户端游戏目录下的 `resourcepacks/ArcartX/resource/model/`，或者通过服主现有的 ArcartX 资源分发流程部署。贴图已嵌入导出的 `.bbmodel`，玩家需要安装匹配的 ArcartX 客户端。

#### 通过 MCP 部署

在 `world_writer` 的环境变量中设置 `TERRAWEAVE_ARCARTX_BRIDGE`，指向目标服的 `plugins/TerraWeaveArcartX`。这一连接独立于普通草稿施工。MCP 所在主机需要能读取导出包，并访问附属插件的数据目录。

1. 用 `list_arcartx_worlds` 查询目标服已加载的世界名和 UUID。
2. 调用 `deploy_arcartx_decorations`，传入导出包的 `export_path` 和目标 `world_uuid`。成功时记录 `operation_id`。同包重导会返回已放置的数量，同一摆件移动后会移走原锚点。遇到占位冲突时，本批整批不写入，回执会带冲突坐标和实际方块。
3. 用 `undo_arcartx_deployment` 传目标 `world_uuid` 和原导入的 `original_operation_id`。如果现场有后续改动，本批撤销会停止并报告冲突。
4. 超时可用 `arcartx_write_status` 查询。需要重试时传同一个 `operation_id` 和相同参数，已完成的操作会返回原回执。

手动操作时，把外层 `.twax.zip` 放入 `plugins/TerraWeaveArcartX/imports/`，用 `/twarcartx import 文件.twax.zip world` 导入。用 `/twarcartx list` 查操作 ID，再用 `/twarcartx undo <操作ID>` 撤销。

摆件使用 ArcartX 的头颅方块载体，占一个真实方块。导出会把 X/Z 对齐到方块中心、Y 对齐到整数标高、朝向对齐到 22.5° 档位，并报告有调整的摆件数量。缩放随模型资源变体发布。使用动画的摆件会跳过。单批最多 2048 个静态摆件，服务端一次写入最多涉及 128 个已生成区块。施工记录和资源分发各自保存。

### AI 施工前的规划归属

地图、建筑和景观建造先阅读[建造设计插件的规则](plugins-src/build-design/SKILL.md)。按任务单记录场地、结构、材质与验收视角，在实际地形上验收代表性试段后，再扩展到整片工程。

对含半砖的草稿试段，可用只读工具 `review_draft_junctions`，传入草稿编号、修订号和接缝两侧的世界坐标。用 `level` 检查连续平台，用 `half_step` 检查设计中的半格过渡，用 `support` 检查承托接触，承托坐标按下、上的顺序输入。工具读取当前存档并叠加指定草稿，返回方块状态、实际标高和结论。未知区块或无法确认形状的方块会单独标注。

每个由 AI 制作的建筑、地台、廊道或园景都必须先归入一个规划。山体、水系、植被和步道也适用。需要独立选中或隐藏的部分分别建规划。同一部分的扩建、材质调整和细节修整沿用原有规划。

1. 先调用 `world_map_info` 和 `planning_state` 查看全图。用 `inspect_plan` 核对已有规划的几何、图层和用途，确认后沿用其 ID，或用 `save_plan` 新建有明确名称的规划。
2. 用 `create_draft` 传入对应的 `plan_id`。需要横跨多个规划的施工，按各部分归属分别创建和导出方案。提交前核对导出方案中的规划 ID、世界 UUID 和草稿修订。
3. 施工后核对实际写入回执。在全景和局部三维中逐项检查隐藏规划时对应内容消失、显示时恢复，并还原检查前的显隐状态。重叠位置按已核对的施工记录显示仍可见的方块。显隐只改变工坊视图，存档保持原样。

工作台使用可读的已提交回执确定方块归属。同机施工时，直接使用本工程导出的方案文件提交。跨主机施工时，保留目标服的写入记录，并确认工作台能够读取对应记录后验收显隐。

直接生成 Anvil 存档时，生成器同时记录每处生成方块的规划 ID、生成后的状态和覆盖前的状态。归属清单存放在工程的 `authoring/generated-construction.json`，图块数据存放在同目录的 `generated-construction/`。将显隐复验作为生成存档的交付步骤。后来在存档里改过的方块按其实际状态保留。

### 自动生成地形

安装并启用 [地形设计插件](plugins/terrain-design.twplugin.json) 后，内置 Agent 和外接 MCP 客户端可以编辑工程内的地形画布。2.0 将每列的浮点高程、整数水位、地表材质和树木密度保存到 128 × 128 图块。不同修订共享相同内容的图块；追加笔划时只写受影响的图块。旧配方可直接预览，在下一次编辑时转换为新修订。

1. 用 `create_terrain_design` 创建方案。省略 `kind` 时从平坦底图开始，也可选河谷、海岛等地貌。可用 `origin: [X,Z]` 关联真实世界坐标。
2. 用 `paint_terrain_design` 带上 `expected_revision`，追加抬高、削低、定高、平滑、材质和树木密度笔划。单点和折线可设半径与羽化，多边形可涂绘整个区域。笔划使用方案内的 `[x,z]`。河道、湖泊和海岸用 `layout.water` 定义，其控制点使用 0 到 1 的归一化坐标。修改时可替换笔划栈，或只提交需要调整的布局字段。
3. 用 `read_terrain_design` 读取修订和取样点的高度、水位及表层方块。用 `preview_terrain_design` 获取全图俯视 PNG，默认返回文件路径和元数据，传 `include_image: true` 可附图。预览显示生成配方，可继续修改后重新预览。
4. 选中或新建规划后用 `create_draft` 建立归属草稿。用 `prepare_terrain_tile` 冻结指定修订的窗口，再把返回的 `path` 和 `origin` 交给 `import_building_template`，并传入当前草稿修订。窗口容量沿用现有草稿导入上限，超出时按窗口分批。通过草稿差异和实际三维核对方块。

**高度图与图层**。创建时可传 `heightmap_path`、`min_y`、`max_y`。输入为与画布同尺寸的 8/16 位非交错灰度 PNG，黑白值线性映射到标高范围。栅格画布每边最多 4096 格，总面积最多 4194304 列。导入后可独立编辑。用 `apply_terrain_mask` 传 `design_id`、`expected_revision`、`mask_path`、`layer` 和 `value`。抬高、定高及树木密度按灰度加权，材质和水位取 50% 轮廓。蒙版提交后成为新的笔刷基底，之前的修订仍可打开。水位笔刷使用 `kind: "water"` 和绝对 `height`；地面低于当地水位时该列出水，设为 -65 可排干。

**打开为工坊工程**。调用 `generate_terrain_project` 并指定 `design_id` 和 `revision`。完成后返回 `project_id`、`project_name` 和工程内的 `terrain_directory`。地图和三维使用工程地形方案的当前修订，刷新视图即可读取最新笔刷或蒙版改动。同一成品重复导入会复用已登记的工程。

**导出 Minecraft 存档**。调用 `export_terrain_world` 并指定修订。若返回 `complete: false`，继续对同一修订调用，完成后返回独立存档的 `world_directory`。导出范围为地形方案本身。三维编辑的方块草稿仍按草稿流程单独处理。

蒙版可用 `min_y`、`max_y` 以及以度为单位的 `min_slope`、`max_slope` 筛选列。设 `layer: "biome"` 可涂绘生物群系，设值为 `auto` 可恢复按气候和水域选择群系。群系在 Java 存档中按 4 × 4 × 4 单元采样。预览工具的 `layer` 可选 `surface`、`height`、`water` 或 `trees`，分别查看地表、高度、水深或植被密度。

**条件涂绘与连续填充**。在 `apply_terrain_mask` 或 `fill_terrain_selection` 的 `filter` 中可组合设置画布范围、高程、坡度、干湿、材质和群系。填充传入画布局部 `start: [x,z]` 时仅处理经过上下左右连通的区域。可用 `match_start` 保持起点的材质、群系或干湿类型。先传 `dry_run: true` 取得匹配列数、实际会变化的列数及边界，再用同一 `expected_revision` 提交。

**工程修订和高度图**。用 `list_terrain_revisions` 查询保存记录，用 `restore_terrain_revision` 将旧修订恢复成同一方案的新修订。用 `export_terrain_heightmap` 保存整张或局部 16 位灰度 PNG。回执含 `min_y`、`max_y`、`origin` 和裁切列数，再导入时沿用同一高度映射。

**内置 Agent 的三维检查**。可用 `browse_world` 查看局部，或用 `open_world_scene` 打开全景。用 `get_scene_view` 核对当前视图，再用 `set_scene_camera` 设置相机。用 `read_world_blocks` 按世界修订核对指定坐标，未知区块返回 `null`。用户要求目视检查时，Agent 可在截图工具中显式传 `include_image: true`。视觉模型每任务最多收到两张工具图片，每张随下一次模型请求提交一次，后续保留文件名和观察记录。

给出地图尺寸即可自动选取地貌。省略 `seed` 时抽取并返回种子。复现时保留返回的 `kind`、种子和尺寸。可组合地貌还会返回解析后的 `layout`，可将其原样交回生成器，或只调整其中一个山体、河道或气候带。

```powershell
npm run terrain -- '{"seed":1,"width":512,"depth":384,"preview":"terrain.ppm"}'
```

宽和深各支持 96–1024 格。`waterY` 默认为 63。终端输出包括地貌、起伏、水面、浅水和树木统计。PPM 鸟瞰包含地表色与水深，可先用于检查水系走向，再挑选局部生成实际方块。

| `kind` | 生成内容 |
| --- | --- |
| `estuary`、`alpine`、`badlands` | 河口潮滩、雪山湖盆、分层荒地 |
| `karst`、`archipelago`、`delta` | 喀斯特峰林、群岛浅海、河流三角洲 |
| `dunes`、`valley`、`volcanic` | 风成沙丘、山间河谷、火山口与火山麓 |
| `mixed` | 根据种子组合山岭、岩台、峰柱、岛屿、沙丘和相应水系 |

传 `layout` 可在同一张图内独立控制地貌、水系、地表岩性和气候。用 `kind: "custom"` 从空白布局开始，或给可组合的 `kind` 局部覆盖布局。不指定 `kind` 直接传布局时，按自定义布局生成。

```json
{
  "seed": 46,
  "width": 512,
  "depth": 384,
  "layout": {
    "baseHeight": 6,
    "climate": "temperate",
    "landforms": [
      {"type":"tower","center":[0.27,0.34],"radius":[0.09,0.12],"relief":88,"bearing":22,"climate":"tropical"},
      {"type":"plateau","center":[0.76,0.65],"radius":[0.19,0.15],"relief":37,"rock":"sedimentary"}
    ],
    "water": {
      "ocean": ["east"],
      "channels": [
        {"points":[[0.16,0.55],[0.52,0.48],[1,0.58]],"width":[0.022,0.032,0.061],"depth":8}
      ],
      "lakes": [{"center":[0.31,0.76],"radius":[0.09,0.05],"depth":7}]
    }
  }
}
```

- `landforms` 支持 `ridge`、`tower`、`island`、`dunes`、`plateau` 和 `volcano`，最多 24 个。中心、半径和河道控制点用归一化坐标。半径分别沿局部两轴，`bearing` 以度为单位。`relief` 和 `baseHeight` 用格表示名义高差，生成器按地图尺寸调整主体起伏。
- `climate` 支持 `temperate`、`boreal`、`arid` 和 `tropical`。可为单个地貌指定局部气候与 `rock`。岩性支持 `stone`、`limestone`、`volcanic` 和 `sedimentary`。
- `ocean` 指定开放海岸所在的地图边。河道 `width` 为相对地图短边的半宽，可逐控制点指定。湖盆半径也相对短边，河深与湖深以格计。水面使用同一个 `waterY`。设 `source: false` 的河道从相连水体取水，孤立时保持干涸。
- 干旱地貌和沙丘内的湖盆会生成浅水边和缓岸，从水线往外逐步接回沙丘。沙丘背风坡的起伏随实际峰间距调整，缩小地图时同步降低沙脊。
- 沙丘湖盆在全部淹水柱铺泥，并在其下铺三格黏土。水线外的缓岸表面用草方块，其下铺泥土，再向外过渡到沙丘。浅海、河口和独立沙滩沿用各自的沉积材料。

```powershell
npm run terrain -- '{"seed":1,"width":512,"depth":384,"blocks":{"file":"terrain-patch.jsonl","minX":216,"minZ":174,"maxX":263,"maxZ":221,"originX":808,"originZ":850}}'
```

窗口坐标从 0 开始，含两端。`originX` 和 `originZ` 平移平面坐标。同一全局地形可切成多个窗口导出，相邻窗口沿用同一种子、尺寸和原点。模块调用可把一次 `generateTerrain(options)` 的结果交给多个 `terrainBlocks(field, bounds)` 迭代器，复用地形计算。JSONL 每行提供 `x`、`y`、`z` 和 Java 版 `state`。方块从地基填到表面，水面连通判定使用全域数据。输出文件需使用新文件名。

先依照归属规则建立规划，在已核实的空地中通过 `create_draft` 和分批 `edit_draft` 预览方块。单批最多 16,384 格。覆盖已有地形前应单独确定清除与保留范围。工具直接计算高度、水域和分类，再按需输出指定窗口的实体方块。终端耗时只统计地形计算，完整地图的方块导出、载入与渲染另计。

### 首次写入、撤销与重做

1. 在织境工坊打开草稿的差异预览，确认改动后点「导出方案」。也可用 `map_workbench.export_draft` 传入 `draft_id`，从返回结果中取 `path`。
2. 用 `world_writer.apply_exported_design` 传入 `export_path`。记录返回的 `operation_id`。确认 `complete` 为 `true`、`conflict_count` 为 `0`，并核对 `changed` 和 `already`。有冲突时查看坐标；同一方案可能已经成功写入其他坐标。
3. 用 `world_writer.world_write_status` 查询操作。遇到超时或部分批次完成时，先查历史和回执，再用同一份导出文件和原 `operation_id` 重试。调用超时且尚未拿到 ID 时，可先通过 `list_world_writes` 找到记录。保留导出文件、`writer-state` 和插件回执，便于恢复。
4. 对 `undoable` 为 `true` 的施工，用 `world_writer.undo_world_write` 和原始写入的 `operation_id` 撤销。重做使用 `world_writer.redo_world_write` 及同一个原始写入 ID。插件会保留施工后由其他操作改过的方块；将冲突坐标留给人工核对。

在工坊删除规划或方案时，对应的归属方块也从地图和三维视图移除。仍启用的重叠方案和原地形按各坐标的写入记录恢复显示，工坊之外的后续编辑保留。用 Ctrl+Z 撤销规划删除，或在「编辑」菜单恢复最近删除的方案。服务器存档的改动通过显式的应用操作执行。

## 开发与构建

在开发包根目录运行 `npm ci`。前端用 Vite 构建，桌面使用 Tauri 2 和 Rust。Rust 使用 1.89 或更新版本。

| 操作 | 命令 |
| --- | --- |
| 前端开发服务 | `npm run dev` |
| 桌面开发窗口 | `npm run tauri -- dev` |
| 单元测试 | `npm test` |
| Windows 构建 | `npm run build`，然后 `npm run build:desktop` |
| macOS 本机构建 | `npm run build:mac` |
| 重新生成图标 | 安装 Python 3 和 Pillow 后执行 `npm run build:icons` |
| Windows 发行包 | 首先生成 release 版 `native-build/release/terraweave.exe`，再用 `python tools/release-windows.py <Node 24.15.0 win-x64 ZIP> <微软 WebView2 Bootstrapper EXE> --archive` 生成便携包和安装器配置 |

Windows 开发构建需要 Visual Studio C++ 工具和 Windows SDK。macOS 开发构建需要 Xcode 命令行工具，本机构建产物位于 `bin/织境工坊.app`。程序通过祖先目录定位 `tools` 与 `assets`，移动程序时保留开发包目录结构。外部 Node 路径可通过 `TERRAWEAVE_NODE` 指定。原版光影 ZIP 的原生 OpenGL 后端支持 Windows。

## 目录与扩展点

| 路径 | 用途 |
| --- | --- |
| index.html、workspace-ui.js、creative-main.js | 桌面界面、命令、地图与三维视图 |
| appearance.js、appearance.css | 主题预设、导入校验、语义颜色与外观设置 |
| viewport-look.js | 画布右键相对移动和指针恢复 |
| src-tauri/src | 原生命令、窗口、剪贴板、离线光影 |
| src-tauri/icons | 透明底山体河流母图、Windows ICO、macOS ICNS 和窗口 PNG |
| tools | 离线存档服务、MCP、构建与测试 |
| assets/minecraft | 预览所需的基础方块模型与纹理 |
| assets/resourcepacks、assets/shaderpacks | 用户添加的材质与光影 |
| server-plugin | 配套写入插件源码 |

## 主题格式

在「视图 → 外观与主题」选择预设、设置界面字号和文字颜色，或展开「面板与控件颜色」调整配色。设置可即时预览，点击保存后同步到同一用户的工程窗口。导出的 JSON 可用于备份或分享主题。

```json
{
  "version": 2,
  "fontSize": 14,
  "preset": "atlas",
  "colors": {
    "background": "#16181d", "chrome": "#1b1e24", "panel": "#23262d",
    "field": "#2b2f38", "text": "#e2e4ea", "muted": "#b0b5c2", "heading": "#f4f5f8",
    "accent": "#aab9fa", "selected": "#363e56", "line": "#424751"
  }
}
```

预设标识支持 `atlas`、`graphite`、`midnight`、`paper`。颜色使用六位十六进制值，字号支持 12–18 的整数。导入旧版主题时会迁移自定义颜色并移除背景图片数据。

## 草稿验收与建筑选址

启用「建造设计」插件后，普通 Agent 会话、工坊内置 Codex 和连接 `map_workbench` 的独立 Codex 均可发现并按需调用本节工具。用户明确要求采用插件的建造规则时，AI 可用 `read_build_design_guide` 读取指南。内置 Agent 也可选用工作流，为当前请求加载对应规则、Skill 和工具。要让工程默认采用自定规则，可以配置工程的 `AGENTS.md` 和 Skill 目录。

`review_draft` 接收 `draft_id` 和 `draft_revision`，检查该修订改动及紧邻的存档方块。报告包含错误、待核实项和提示的总数，优先返回错误，最多列出 500 个坐标。AI 可用 `preview_draft` 的 `focus` 参数在三维预览定位问题。相邻道路、围栏等尚未应用的其他草稿可单独验收。

独立栏柱还会检查上下接触面。四侧连接均关闭时，若上下两端都有明确空隙，报告标出栏柱坐标。例如下半砖托住上方栏柱时，柱脚与砖面相隔半格。可在柱脚这一格把台阶补成双半砖，让柱础与栏柱接实。

### 重复构件的用途与位置

`create_draft` 和 `update_draft` 可保存 `component_checks` 模板列表。每个模板包含名称 `name`、一组 `instances` 和一组 `checks`。实例用世界坐标 `origin` 和水平朝向 `facing` 定位。每个检查用 `role` 说明用途，`from`、`to` 定义含两端的局部方块范围，三项坐标依次为沿朝向、向上、向右。每格应匹配 `allow` 中的一个方块 ID。可选 `facing` 使用 forward、right、back、left，可选 `properties` 核对诸如半砖的 type 和楼梯的 half。更新草稿时传空列表可移除模板。

`review_draft` 也接受本次调用的 `component_checks`。这些临时规格会同草稿原有规格一起检查，请求结束后无需写回草稿。墙柱合并后可用它复查最新修订里楼梯、门洞和平台的净空。

例如以四格长凳的第一格座面为原点、沿凳长定朝向。座面从 `[0,0,0]` 到 `[3,0,0]` 应为向右的云杉楼梯；右侧栏顶从 `[0,1,1]` 到 `[3,1,1]` 应为下半砖；再上一层应留空。普通草稿验收会把每个实例的错位、多放、缺件和未知方块分别定位。预期来自施工设计，先确定样件，再登记实例。尚未声明的用途和位置仍需人工复核。

### 直桥与折线桥的桥轴


在 `create_draft` 或 `update_draft` 中保存 `bridge_axis`。每次调用草稿验收工具都会用当前修订和存档重测。可以引用 `route_plan_id`，验收时按该路线当前的 X/Z 控点顺序分段。也可以在草稿中固定设计控点 `points`。两个控点定义直桥，三个及以上控点定义折线。坐标以方块中心的格索引计，偶数宽的直桥可用半格中心。

云梁直桥的草稿验收参数如下。每个横断面在指定 Y 范围内找到所列材料的最高一排，量两端的中点。桥面用铺装标高，屋脊用覆盖高低屋盖的高度带。半径按横断面格数设置，给实际边缘留出空隙。

```json
{
  "points": [[11, -56], [81, -56]],
  "layers": [
    {"name":"桥面","y":[81,81],"materials":["minecraft:spruce_planks","minecraft:polished_andesite","minecraft:andesite","minecraft:andesite_stairs"],"radius":8},
    {"name":"屋脊","y":[88,102],"materials":["minecraft:deepslate_tile_slab","minecraft:deepslate_tile_stairs","minecraft:deepslate_brick_slab","minecraft:polished_deepslate_slab"],"radius":8}
  ]
}
```

折线桥为每个构件填写 `width`，单位为沿网格横断面数出的格数。直段沿主坐标逐格取样，转角合并前后两段及折点处同宽方形平台的占地。连续屋脊可用宽 1 的脊线材料，桥面按规划铺装宽度填写。折点上的两个相邻分段各检查一次。选择能区分桥面与周边地形的材料，读取不到的方块记为待核实。报告的 `bridge_axis` 给出构件断面总数、错误数和待核实数，`findings` 中的 `bridge_axis` 项给出段号和定位坐标。旧草稿可用 `update_draft` 补录，明确移除规格时传 `bridge_axis: null`。

可选的 `walk_start` 和 `walk_targets` 使用脚部格坐标，例如入口 `[10,65,20]` 与楼上平台 `[[18,69,20]]`。步行估算支持整砖、半砖、直楼梯和可开启的木门，按端点外扩八格检查，允许一格下落。未知区块、复杂碰撞形状或搜索预算不足时，未找到的路线可返回待核实。`lighting` 默认为 true，按附近常见方块光源估算暴露整砖上方的夜间暗点。特殊光源、局部遮光和具体生物生成条件需要游戏内复核。

`recommend_build_sites` 接收区域规划的 `plan_id`、`width` 和 `depth`（各 1–128 格），默认同时考虑 0° 与 90° 两种占地方向。使用 `rotate: false` 固定朝向，`allow_water: true` 允许涉水，`exclude_plan_ids` 可指定其他区域为禁占范围。

候选矩形需完整落在规划内。工具从存档读取地表，穿过常见植被和水体寻找地面，排除已知空域、未知列和可识别的建筑材料。地坪取占地标高的中位数，在设有规划高度时按高度范围筛选。结果中的 `cut`、`fill` 是估计的挖填格数，`water_columns`、`vegetated_columns` 是受影响的地表列数。工具按挖填总量加上涉水和植被代价排序，最多返回五个互不重叠的候选。大规划的 `stride` 表示候选起点的采样步距，每个入选占地都逐列检查。
