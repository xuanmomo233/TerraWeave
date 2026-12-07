# 织境工坊

织境工坊是供 AI 与用户协作的 Minecraft Java 版地图创作工作台。用户和 AI 一起规划区域、设计地形和制作建筑。AI 通过 MCP 操作工坊，用户在二维地图与三维场景中查看草稿、提出修改和验收方案。验收后的方块方案可由配套写入工具和 Paper 插件应用到游戏世界。

**项目维护者** [xuanmomo233](https://github.com/xuanmomo233) · **合作及商业授权 QQ** `1451759359`

> NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

## 使用方式

打开支持 MCP 的 AI 客户端，例如 Codex，把下面这段话复制发给你的 AI。

```text
请阅读这个项目的 README，协助我安装织境工坊并配置 MCP。连接后，请通过 MCP 操作工坊，和我一起规划区域、设计地形和制作建筑。

https://github.com/xuanmomo233/TerraWeave.git
```

## 下载

当前桌面版本 [v1.1.1](https://github.com/xuanmomo233/TerraWeave/releases/tag/v1.1.1)。

| 下载 | 使用方式 |
| --- | --- |
| [Windows x64 便携开发包](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.1.1/TerraWeave-1.1.1-windows-x64-portable.zip) | 完整解压后双击第一层的 `织境工坊.exe` |
| [Windows x64 双语安装包](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.1.1/TerraWeave-1.1.1-windows-x64-setup.exe) | 安装向导支持简体中文、English 和自选目录 |
| [Paper 桥接 1.3.0](https://github.com/xuanmomo233/TerraWeave/releases/download/plugin-v1.3.0/TerraWeave.jar) | 用于向游戏世界应用方案，支持模板实体数据 |

v1.1.1 补齐 Every Compat 的吊扇、单双箱与营火和火把粒子预览，并修复多个联动模块的注册名和材质读取。

v1.1.0 支持将 WorldEdit 和 Litematica 模板导入草稿，保留盔甲架姿势与装备、箱内物品和告示牌文字。三维预览扩展了 FramedBlocks 的伪装几何、Every Compat 的跨模组木材，以及 Supplementaries 的装饰与动画。从「渲染设置 → 打开模组文件夹」放入自己的模组和依赖 JAR，再点「扫描并加载模组」。发行包不附带这些 JAR。

## 许可证与合作

织境工坊采用[源码可见许可](LICENSE)。你可以制作并出售自己创作且有权销售的地图。工坊本身的商业使用、转售、捆绑收费和付费托管需要事先取得书面授权。发布修改版须按同一许可免费提供对应源码及构建文件。[第三方声明](THIRD_PARTY_NOTICES.md)列出了依赖、Minecraft 兼容数据和各自的许可。

## 启动与目录

Windows 便携开发包完整解压后，双击第一层的 `织境工坊.exe`。也可运行安装包，选择 English 或简体中文以及安装目录，再从开始菜单启动。两个发行包均内置工作台所用的 Node.js 运行时。

从「文件 → 世界存档来源」选择 Java 版存档根目录或直接选择放有 `.mca` 的文件夹。裸区块目录会用区块里的 DataVersion 推断预览资源版本，存档时间等缺失的元数据保留为未知。工坊直接读取原文件夹。首次进入三维时会准备对应版本的 Mojang 原版模型和贴图，缓存后可离线使用。

在存档来源或新建工程中可以选择主世界、下界和末地。工坊识别 Java 版的 `region`、`DIM-1`、`DIM1` 和 26.1 起的 `dimensions/minecraft` 布局，也可从旧版 Paper 的同名拆分世界读取对应维度。裸区块目录名无法识别维度时，可手动指定。每个维度使用独立的工程身份。下界和末地使用工坊环境光，下界内部可通过地图 Y 切片查看。

点击标题栏的工程名称，或使用「文件 → 切换工程」。新工程可从空白规划、虚空世界或已有存档开始。「切换到此工程」会在当前窗口载入目标存档及其工程会话。「新窗口打开」用于同时操作多个工程。若目标工程已有窗口，可点「显示窗口」返回该窗口。每个工程独立保存规划、草稿和视图。

双击启动程序会打开上次在前台使用的工程。如果这个工程已有窗口，会直接显示该窗口。首次使用或上次的工程已移除时会打开原工程。Codex 启动时沿用同一规则，也可以用 `TERRAWEAVE_STATE` 明确指定工程。后台截图保留桌面的工程选择。

工程列表可重命名工程、打开工程目录及打开关联存档目录。打开已有存档时，只保存原目录的路径，预览直接读取原存档。工程目录保存规划、草稿、快照和缓存，本机创建的虚空世界保存在该工程的 `worlds` 下。

「文件 → 备份当前工程」生成带校验清单的备份文件夹。「恢复工程备份」校验文件后创建独立工程。外部存档随备份保留关联路径，工程内创建的世界随工程文件备份。移动已有存档后，在「世界存档来源」选择新目录并勾选「这是迁移后的同一个存档」。

属性栏中的未保存输入会按对象暂存。正常重启会恢复该工程的三维标签和相机位置。

## 导入模组存档

工坊支持打开含模组方块的 Minecraft Java 版存档，包括 Forge 和 Fabric 世界。从「文件 → 世界存档来源」选择存档，再到「渲染设置 → 打开模组文件夹」，把存档对应版本的模组和依赖 JAR 放进 `assets/mods`，然后点击「扫描并加载模组」。预览使用工坊已支持的方块模型、贴图及专用渲染。模组和依赖由用户自行提供。

### 已验证的模组预览

下表以 Java 1.20.1 的实际 JAR 为主，列出已验证的模型和存档外观范围。

| 模组 | 已验证的预览内容 |
| --- | --- |
| Doday 1.1.2 | 108 个注册方块的代表状态、模型和贴图 |
| Supplementaries | 书堆、罐子、笼子、黑板、花箱、路标、挂旗、布告栏、展示架及部分装饰动画。Moonlight、Farmer’s Delight 等联动资源从对应依赖 JAR 读取 |
| FramedBlocks 9.4.3 | 单双伪装材质、斜面与楼梯、可调厚度和折叠偏移。已检查 206 个注册方块的 908 组状态 |
| Rechiseled | 方块模型和随邻块变化的 Fusion 连纹贴图 |
| Beautify!、Decorative Blocks、Twigs、Handcrafted、Architects Palette | 装饰方块的模型、贴图和适用的朝向或连接状态。Beautify! 吊盆和画框读取存档中的植物或图案状态 |
| Create、Create Deco | 已验证的装饰方块模型和贴图。Create Deco 的共用标牌模型从 Create JAR 读取 |
| Macaw’s 系列 | Windows、Roofs、Furniture、Doors、Trapdoors、Bridges、Fences and Walls、Lights and Lamps、Paths and Pavings、Stairs 的方块资源 |
| Every Compat (Wood Good) | 验证了 82 个联动模块与依赖组合。包括 Quark、Woodworks、Storage Drawers、Macaw’s 系列、Refurbished Furniture、Blocks + 等的跨模组木材方块，并涵盖单双箱、吊扇、营火和壁挂火把等专用预览 |

<details>
<summary>Every Compat 已核对的联动依赖（按模组 ID）</summary>

- `absentbydesign`、`another_furniture`、`architects_palette`、`backpacked`、`barkcarpets`、`bbb`、`beautifulcampfires`、`beautify`、`bewitchment`、`blocksplus`、`blockus`、`buildersaddition`、`buildersdelight`
- `campchair`、`cfm`、`clutter`、`copperagebackport`、`corail_pillar`、`create`、`dawnoftimebuilder`、`decoration_delight`、`decorative_blocks`、`dramaticdoors`、`excessive_building`、`exlineawnings`、`farmersdelight`、`friendsandfoes`、`functionalstorage`、`furnish`
- `handcrafted`、`hearth_and_home`、`infinitybuttons`、`lightmanscurrency`、`lolmct`、`lolmcv`、`mctb`、`mcwbridges`、`mcwdoors`、`mcwfences`、`mcwfurnitures`、`mcwlights`、`mcwpaths`、`mcwroofs`、`mcwstairs`、`mcwtrpdoors`、`mcwwindows`、`mighty_mail`、`missingwilds`、`more_beautiful_torches`、`mosaic_carpentry`
- `nfm`、`oreberriesreplanted`、`pokecube_legends`、`premium_wood`、`quark`、`redbits`、`redeco`、`refurbished_furniture`、`regions_unexplored`、`shutter`、`sob`、`storagedelight`、`storagedrawers`、`stylishstiles`
- `table_top_craft`、`timber_frames`、`tropicraft`、`twigs`、`twilightforest`、`unusual_furniture`、`valhelsia_furniture`、`valhelsia_structures`、`variantvanillablocks`、`vct`、`villagersplus`、`wilderwild`、`woodenhoppers`、`woodster`、`woodworks`、`xercamod`、`youkaishomecoming`

Premium Wood 使用 1.20.4 JAR 验证资源。Timber Frames 的 Alpha 和 Beta 形状使用 2.0.0 验证。联动方块的注册名和基础模型可在[模块映射](workbench/tools/everycompat-modules.mjs)中查看。

</details>

其他模组提供标准方块状态、JSON 模型和贴图时可尝试加载。由模组代码生成的模型、容器内容和动画需要相应的专用渲染适配。[更多加载与预览说明](workbench/SDK.md#插件与-mcp-使用指南)

## Blockbench 模型与动画

从「文件 → 模型库」导入 Blockbench 4.x 或 5.x 的 `.bbmodel`。支持立方体、多边形网格、分组枢轴和嵌入或同目录 PNG。动画下拉框可播放位置、旋转和缩放关键帧，支持线性、阶梯、Catmull–Rom 和贝塞尔曲线。关键帧可用 MoLang 的动画时间、数学函数和变量驱动。依赖游戏实体状态的表达式、效果轨道和特殊骨骼求值会显示提示。已有工程模型会从留存的 `.bbmodel` 恢复可播放的表达式轨道。

选择一个模型和动画，填写世界 X、Y、Z、朝向与缩放，然后添加摆件。也可先在三维中选择方块，再用其顶面中心放置模型原点。摆件可以关联规划，随该规划及其图层显隐。模型原文件、贴图副本和摆件保存在工程的 `models` 目录并随工程备份。摆件可用于工坊三维构图和截图。游戏端使用需要匹配的资源包和模型部署。

- `workbench/`：桌面端、Codex 工具、Paper 桥接源码与测试。
- `workbench/project-state/workbench/planning.json`：规划图层、区域多边形、路线、地点和最近 40 步规划撤销。
- `map-view.json`：上次地图中心、比例和旋转角；`map-cache/`：最多 192 个可重建地形图块。
- `workspace.json`：工程及已有局部数据目录。
- `regions/`、`snapshots/`：内部版本描述与按内容去重的方块数据，不直接作为区域列表。
- `drafts/`、`history/`、`captures/`：设计草稿、实际世界修改记录、保存的预览图。
- `test-server/`：Paper 1.20.1 测试服。Java 1.20.1 客户端连接 `127.0.0.1:25573`。

离线读取器支持 [1.20.1 至 26.3 的 23 个 Java 正式版](workbench/minecraft-version.js)的 Anvil 区块，支持 GZIP、Deflate、无压缩、LZ4 和外置区块。26.3 存档中的紧凑方块调色板会按该版本的默认方块状态解码。实景验收覆盖现有 1.20.1 地图、26.2 出图样例和 26.3 正式版生成的世界。开发工程可通过 `TERRAWEAVE_STATE` 指向独立工程目录。移动程序时保留 `tools` 和 `assets`，并更新本机的 MCP 路径。

## 编辑器操作

同一存档的全景和局部三维共用已加载的背景模型。返回最近的局部窗口时，快照和切层一致就能复用编辑网格。地图总览单独缓存地表和 Y 切片，返回原视角时可以直接显示。隐藏已施工的规划后，只更新受影响的图块。

工坊会按可用系统内存调整图块数据缓存，按图形适配器和内存余量调整驻留模型的数量和缓冲区预算。相机移动时，已驻留的模型可以直接重绘。预算内可驻留整个场景时，缩放和转向复用同一批模型。用 `get_scene_view` 的 `render_stats.render_capacity` 查看当前预算。

顶部为菜单、文档标签和常用操作；左侧为工具栏及规划图层树；中央在地图总览与连续三维场景之间切换；右侧为当前对象属性；底部为编辑历史、预览图片和保留的数据版本。左右及底部面板可拖动调整大小。

选择规划、切换工具和显示／隐藏会立即反馈，再顺序保存；连续点击以最后一次选择为准。规划条目右键提供聚焦、细化、重命名和删除等工作台操作；文本框右键提供剪切、复制、粘贴和全选。界面不使用浏览器的返回、刷新、查看源代码等默认菜单。

窗口使用统一深色顶栏：空白处可拖动，双击切换最大化；右上角提供最小化、最大化／还原和关闭按钮。

1. 打开「地图总览」，查看已有世界地表。「全图」覆盖所有已保存地形；首次打开会优先聚焦有内容的位置。斜线表示未知地形，深色空白表示已生成但没有方块的空域。
2. 用 B 拖框建立区域，O 逐点画多边形，P 画路线，M 放置地点。拖动控制点调整后，按 Enter 或点「保存规划」提交。地图可选择 Y 切片，也可为规划指定最低和最高 Y。规划不受 Minecraft 区块边界、大小或局部预览体积限制。
3. 在右侧填写名称、用途和风格说明；选中对象可整体拖动，或拖动控制点调整边界。左侧分图层管理建筑、道路和地点，支持创建与重命名图层。
4. 规划和图层的眼睛按钮同时控制规划标记与有施工回执的建筑。隐藏后条目在树中灰显。「删除规划」或 Delete 移除规划，可用 Ctrl+Z 恢复。需要拆除实际方块时，通过写入 MCP 执行施工撤销。
5. 点「全景三维」或顶部「三维」，浏览整个已保存世界。实景全部使用方块模型及贴图，保留台阶、树叶、植物、建筑侧面和悬空结构，不按视距替换成纯色体块。模型按批次加载并合并贴图，仅隐藏被不透明方块遮住的面；较大的场景按观察区域和阴影范围驻留真实模型图块，并限制驻留顶点数。双击三维表面进入对应位置的方块编辑，也可从二维地图双击位置或选择规划后「进入三维细化」。局部读取不新增区域条目或世界副本。
6. 创建设计方案，用画笔或 Codex 在任意世界坐标修改稀疏草稿。AI 施工须先划分规划，创建方案时带上规划 ID。原始、设计和差异视图帮助核对，再导出明确的修订。「导出方案」生成包含世界 UUID、草稿修订、规划归属、原始方块和目标方块的 JSON。同一方案的后续修订可以继续交给写入 MCP。[AI 施工前的规划归属](workbench/SDK.md#ai-施工前的规划归属)

地图右键拖动可任意旋转，角度框支持精确输入，「归北」恢复北向上。三维默认是自由相机：WASD 移动，右键转头，中键平移，空格／E 上升，Q／C 下降，Shift 加速。滚轮向观察方向移动；右侧可调整速度。点击「自由相机」可切换到环绕模式。相机位置与朝向独立于任何固定旋转中心。

右侧相机属性支持输入世界 X／Y／Z、方位角和俯仰角，再点击「应用相机位置与朝向」或 Enter。方位 0° 朝北，90° 朝东；俯仰正值朝上。编辑中的值不会被实时状态回填覆盖。实景默认关闭网格、区域框和规划叠加，编辑辅助可单独开启。

「滚轮灵敏度」默认 20%，独立于 WASD 移动速度；可在右侧调整为 1%–100%，设置会保留。自由相机前后移动、环绕缩放和二维地图缩放都限制单次滚动幅度，避免鼠标或触控板的大幅输入造成视角跳跃。

全景三维提示「部分实景图块未驻留」时，点「完整预览」可分批绘制实景。相机按钮保存当前视角，按同样的方式补齐画面里的图块。启用光影时，各批共享阴影图与深度缓冲，整个画面使用当前光影包合成一次。

窗口失焦会停止移动和转头。取消区域拖拽会恢复原边界。关闭最后一个三维文档会返回地图总览。截图时相机暂时锁定，结束后恢复视角。从局部实机视图导出全景图片后，也会回到原来的文档和位置。

移动相机时复用已加载的编辑窗口。较大场景的驻留范围变化时异步准备真实图块，F5 从存档更新模型与光照修订。局部编辑区保存周围方块作为渲染上下文，并按完整方块替换背景，避免水面、草地和跨边界植物留下矩形接缝。

视口右上角的眼睛开关「显示屏障」显示 barrier 的红色图标。实景和地图默认保持屏障透明；局部编辑显示每个屏障的准确位置，全景远处稀疏显示标识，避免密集图标遮住场景。该开关不改变世界方块或碰撞属性。

| 操作 | 控制 |
| --- | --- |
| 地图选择 / 区域 | V 选择与移动；B 拖框；O 多边形 |
| 路线 / 地点 / 平移 | 地图中 P / M / H |
| 选择方块 | 三维中 V，左键点击 |
| 画笔 / 橡皮 | P / E；画笔左键放置相邻方块，Shift 替换当前方块 |
| 视角 | 右键旋转，中键平移，滚轮缩放；Alt+左键也可旋转 |
| 聚焦与方向 | F 聚焦；7 俯视，1 北向，3 东向；G 网格 |
| 漫游 | 开启「漫游」后 WASD，空格上升，C 下降，Shift 加速，右键转向 |
| 保存 | Ctrl+S 保存当前规划或方案属性 |
| 撤销 / 重做 | Ctrl+Z / Ctrl+Y；地图中处理规划，设计文档中处理草稿 |
| 导出方案 | Ctrl+Enter 或「导出方案」 |
| 刷新 / 截图 | F5 / Ctrl+Shift+P |

画笔、橡皮和范围填充写入草稿。草稿支持设计、原始、差异视图；绿色新增、橙色替换、红色删除。应用后仍可修订并继续施工。写入 MCP 的提交、撤销和重做会通过插件检查实际方块状态，保留后续外部改动。

选中的规划 ID、精确顶点、道路宽度、图层、备注和版本一起提供给 Codex。相机按钮保存当前所见视角，保留位置、方向与视口比例；Codex 仍可指定六个方向或任意世界相机。全景图片同时保存实际方块状态、模型几何、贴图图集和修订哈希；精细窗口图片另外绑定原始方块快照。后续修改不会覆盖对应讨论上下文，图片面板可浏览和放大实际 PNG。

在「预览图片」中选择一组后点击「删除本组」。需要一起清理多组时，点击「多选」，勾选对应项目，再点「删除所选」。确认删除后，工作台会回收失去引用的方块快照。

## 数据不会因每次刷新而无限增长

地图拖动、旋转和选区只更新规划与视图设置。地形读取 Anvil 存档并按固定文件名缓存，二维图块最多 192 个，完整模型数据 `model-cache/` 最多 384 个。`volume-cache/` 保留场景索引及空间分析工具的有限缓存。局部窗口使用 SHA-256 对数据对象去重，并限制预览缓存。主动保存图片时会冻结对应的渲染证据。

内存中的模型图块缓存只保留当前世界修订，取消载入会回收尚未提交的图形资源。新场景在完整构建后替换旧场景，防止关闭或切换视图时残留半成品。

默认仅保留当前区域工作版本、最多 3 个临时预览。未引用的旧数据自动回收。草稿基线、手动检查点和已保存图片依赖的数据会保留，以便继续编辑或准确讨论；这些不属于可丢弃缓存。草稿撤销保存稀疏方块差异，最近 20 步，不为每一步复制整张地图。

工具菜单的「整理未引用缓存」立即执行回收。已保存图片和世界修改历史是工程资产，按实际操作保存。

## Codex 接口

`workbench/.codex/config.toml` 配置 `map_workbench`。旧聊天尚未加载工具时，可以在 `workbench` 使用 `node tools/creative-workbench.mjs <工具名> '<JSON参数>'`。

- 总览与导航：`world_map_info`、`world_map_tile`、`world_surface_at`、`open_map`、`browse_world`、`open_plan_detail`。
- 全景三维：`world_scene_info`、`world_model_tile`、`open_world_scene`、`get_scene_view`、`capture_world_scene`、`inspect_captured_scene`。`get_scene_view` 读取用户当前相机；`capture_world_scene` 未指定角度时保存当前视角。全景及精细窗口截图均支持 `show_invisible` 控制屏障图标。`world_volume_tile` 仅作为粗体块空间分析接口，不用于实景画面。
- 当前三维视图可用 `set_scene_camera` 设置世界坐标 `position` 和 `target`，并用 `expected_view_id` 校验当前标签。`get_scene_lighting` 可读取光影状态、当前帧分辨率和光影场景准备次数。`set_scene_lighting` 支持 `day_time`、`pack`、`night_vision` 和 `low_power`，其中 `day_time: null` 恢复跟随存档时间。「场景光照 → 低配光影预览」也可以按工程切换。开启后，移动期间复用容量允许的已载入模型，按镜头裁剪不透明地形。停稳后补载附近图块并恢复清晰画面。截图按指定尺寸和光影包的原始阴影分辨率导出。
- `render_settings` 列出安装的材质包和光影包。包文件可共用，启用的材质包顺序和光影包按工程保存。`set_resource_packs` 按从低到高的优先级应用 `pack_order`，空列表恢复原版材质。`set_shader_pack` 选择光影包 ID 或 `off`，`get_render_state` 核对当前工程窗口实际加载的配置。
- `set_map_view` 立即打开指定中心、缩放、旋转和切片的地图。`set_scene_options` 控制三维预览模式、规划叠加、屏障标识，以及局部窗口的高度范围、网格和选区框。用 `get_scene_view` 读取当前视图选项和局部窗口高度范围。
- `capture_map`、`capture_world_scene`、`capture_views` 和 `capture_current_view` 均支持 `include_image: false`。PNG 仍保存在工程里，工具只返回文件路径和元数据。
- 规划：`planning_state`、`create_layer`、`update_layer`、`save_plan`、`select_plan`、`inspect_plan`、`delete_plan`、`delete_layer`、`undo_plan`、`redo_plan`。
- 已有局部数据：`list_regions`、`open_region`、`refresh_region`。`entity_id` 是稳定对象 ID，`id` 是具体保留版本；局部窗口大小属于渲染实现，不限制地图规划。
- 精确讨论：`inspect_region`、`read_region_blocks`；有意义的旧版本用 `save_checkpoint` 固定。
- 草稿：`create_draft` 传 `plan_id` 创建地图级稀疏方案；`edit_draft`、`undo_draft`、`redo_draft`、`inspect_draft`、`preview_draft`、`export_draft`、`update_draft`、`delete_draft`。预览可传世界坐标 `focus` 浏览任意施工位置。
- 既有写入记录可通过 `list_history` 查看。后续写入记录由配套写入 MCP 持久化。
- 图片：`capture_map`、`capture_views`、`list_captures`、`read_capture`。`inspect_captured_plans` 读取对应图片冻结的规划几何。返回真实 PNG 内容、世界 UUID、规划／草稿版本、相机与数据哈希。
- 工程：`workspace_status`、`save_workspace`、`list_region_versions`、`compact_storage`。

全景来自已保存的完整区块，使用实际方块状态、模型和贴图。F5 重新读取已经落盘的存档。水面隐藏相邻水方块之间的内部面，共享边界高度，并使用实际水贴图。当前世界中的甘蔗、竹子、炼药锅水面、箱子和旗帜均有渲染路径。

告示牌可以从存档显示两面文字、染色与发光标记。旗帜按存档顺序绘制原版图案，选择容器时可以查看名称、槽位和物品数量。尚未生成的战利品保持待生成状态。透明方块随镜头按距离从远到近绘制，预览和截图使用相同的排序逻辑。基础渲染的夜视按 Minecraft 版本调整环境光，使用光影包时由光影包决定效果。实体动画、定制旗帜图案和复杂透明交叠仍可能与 Minecraft 不同。未知地形保持未知。预览和规划保存在工程内，实际施工由独立写入链路执行。

## 独立写入链路

`map_workbench` 负责读取存档、规划、预览和导出。需要施工时，`world_writer` 把固定修订交给 Paper 上的 TerraWeave 插件。安装 `TerraWeave.jar` 后，将写入 MCP 的 `TERRAWEAVE_WRITE_BRIDGE` 指向目标服的 `plugins/TerraWeave`。写入端按批次保存请求和回执，失败后可用原操作 ID 续接。[插件安装、MCP 配置和撤销指南](workbench/SDK.md#插件与-mcp-使用指南)

纯 Forge 和 Fabric 的写回由有需要的用户自行实现和验证。可使用导出的方案 JSON，或通过 `TERRAWEAVE_WRITE_BRIDGE` 接入现有文件协议。第三方桥接在该目录写入 `heartbeat.json`，读取 `requests/<UUID>.json`，校验目标世界 UUID、游戏版本和原方块状态后，在 `receipts/<UUID>.json` 返回请求 SHA-256、写入结果及冲突记录。[写入协议实现](workbench/tools/world-writer.mjs)

仓库内的开发配置连接已有测试服。部署时使用目标服的插件目录和独立的操作记录目录。

TerraWeave 插件 1.2.0 在 Paper 1.20.1 至 26.3 范围内通过了 20 个官方可用构建的实服验收。箱子、木桶和旗帜均完成写入、撤销、重做及完整 SNBT 比较。26.3 另验证了工坊导出的白杨原木方案在服务端提交、保存及撤销。1.20.3、1.21.2 和 26.1 在 Paper 官方下载服务中无可下载构建。

新导出的方案携带存档版本。插件在写入前校验目标世界 UUID 和运行版本。撤销和重做会核对方块状态及 NBT，保留之后在目标服做的改动。世界存档和历史记录目前无法跨文件原子提交。[Paper 版本验收明细](workbench/SDK.md#paper-版本兼容)

## 离线光影

在 Windows 工作台的「视图 → 渲染设置」选择光影目录中的原版 ZIP。BSL v8.4 与 Sildur’s Vibrant High v1.51 已在存档场景出图。计算管线使用 OpenGL 4.3，支持 `.csh`、固定或按画面尺寸计算的工作组、二维图像及存储缓冲。可以在光影目录放置同名 `.zip.txt`，按行写入 `选项名=值`，再应用光影。

「渲染设置 → 释放显卡缓存」会返回地图并释放三维和光影资源。工程标签继续保留，再次打开三维时按需加载。MCP 可用 `release_gpu_cache` 执行相同操作。

支持光影包声明的 PNG 纹理。若包声明了模组命名空间的纹理，例如 `fixture_mod:textures/probe.png`，可将导出的 PNG 放在 `shaderpacks/光影包.zip.inputs/assets/fixture_mod/textures/probe.png`。依赖 Distant Horizons 或 Voxy 的实时几何、模组帧缓冲或其他专用输入的包仍需对应数据适配。工作台按包的必需功能报告兼容问题。

Java 1.20.1 主世界的离线光影使用原版计算规则生成 16 × 16 光照表，并从该版本的生物群系数据计算天空和雾色。对应亮度默认 50%，空气雾色使用 12 区块视距作为参考。水下跨生物群系时按 5 秒插值，岩浆和细雪使用各自的雾色。火把光照表以 20 Hz 更新，离线预览和截图使用可重复的随机序列。

Java 1.20.1 的三维预览与截图会绘制盔甲架，并重建火把、营火、火焰与气泡柱等持续粒子。盔甲架的姿态来自同维度的 `entities/*.mca`，粒子来自显示中的方块状态。截图元数据会记录这两类内容的数量。战斗和爆炸等即时粒子需要相应的事件记录。

## 开发

`npm run build` 构建界面。关闭工作台后执行 `npm run build:desktop`，会同步更新仓库顶层的 `织境工坊.exe` 和 `workbench/bin/TerraWeave.exe`。在 `workbench` 下用 PowerShell 7 执行 `./tools/build-server.ps1` 构建 Paper 插件，输出 `packages/TerraWeave.jar`。`native-build/` 是可回收的开发缓存，运行程序不依赖它。

`npm run test:entities:live` 在已有测试服上验收箱子、木桶和旗帜的写入、撤销、重做与冲突保护。运行前将构建好的新插件放入测试服的 `plugins` 目录，并保持测试服停止。

`npm test` 为单元测试；`npm run test:map` 验证地表、模型及规划核心逻辑；`npm run test:storage` 检查去重与缓存。`npm run test:ui` 在隔离浏览器检查地图绘制、旋转、隐藏／删除／撤销、150% 缩放、面板边界、三维和截图恢复，不改动真实规划。`tools/verify-map-codex.mjs` 用独立 Codex 进程检查工具调用、实际读图及临时规划清理。`npm run test:writer:live` 独立启动已有测试服，执行一次可逆写入并关服。离线界面回归直接读取保存的世界。

`npm run test:materials` 使用隔离场景复验原版和当前材质包的方块着色、特殊模型、贴图方向、加权变体与动画，并保存实际渲染图和检查报告。

跨版本审计可运行 `node tools/verify-vanilla-materials.mjs <客户端目录> <报告.json>`。客户端目录按 `1.20.1.jar` 等版本名放置 Mojang 原版客户端，脚本检查每版方块状态选出的模型、贴图与动画元数据。26.3 的玻璃和特殊方块可分别用 `npm run test:materials -- --glass-26.3` 和 `npm run test:materials -- --special-26.3` 出图复验。
