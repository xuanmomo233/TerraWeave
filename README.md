# 织境工坊

织境工坊是供 AI 与用户协作的 Minecraft Java 版地图创作工作台。用户和 AI 一起规划区域、设计地形和制作建筑。AI 通过 MCP 操作工坊，用户在二维地图与三维场景中查看草稿、提出修改和验收方案。验收后的方块方案可由配套写入工具和目标服的桥接插件应用到游戏世界。

**项目维护者** [xuanmomo233](https://github.com/xuanmomo233) · **合作及商业授权 QQ** `1451759359`

> NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

## 使用方式

**推荐把大部分工具和插件交给 AI 通过 MCP 调用。** 你负责说明目标、选择规划、查看预览和验收结果。地形分析、批量草稿编辑、模板导入、截图核验和方案导出可由 AI 连贯完成。插件安装、模型连接、添加本地素材和视口预览可直接在工坊操作。

打开支持 MCP 的 AI 客户端，例如 Codex，把下面这段话复制发给你的 AI。

```text
请阅读这个项目的 README，协助我安装织境工坊并配置 MCP，列出该项目主要功能和附属插件功能，供我挑选功能，和我一起规划区域、设计地形和制作建筑。

https://github.com/xuanmomo233/TerraWeave.git
```

## 下载

当前桌面版本 [v1.3.1](https://github.com/xuanmomo233/TerraWeave/releases/tag/v1.3.1)。查看[本版更新与升级说明](docs/releases/v1.3.1.md)。

| 下载 | 使用方式 |
| --- | --- |
| [Windows x64 便携开发包](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/TerraWeave-1.3.1-windows-x64-portable.zip) | 完整解压后双击第一层的 `织境工坊.exe` |
| [Windows x64 双语安装包](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/TerraWeave-1.3.1-windows-x64-setup.exe) | 安装向导支持简体中文、English 和自选目录 |
| [工坊插件合集](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/TerraWeave-1.3.1-workbench-plugins.zip) | 解压后按需安装。功能插件位于第一层，26 个模组预览适配位于 `mods/` |
| [现代 Java 服务端写入桥接 1.7.0](https://github.com/xuanmomo233/TerraWeave/releases/download/plugin-v1.7.0/TerraWeave.jar) | 安装到目标服的 `plugins/` 后重启。适用核心和版本见[实服兼容矩阵](workbench/SDK.md#当前源码的实服兼容矩阵) |
| [1.12.2 桥接 1.0.1](https://github.com/xuanmomo233/TerraWeave/releases/download/plugin-v1.7.0/TerraWeave-1.12.2.jar) | 安装在 Bukkit 兼容的 1.12.2 服务端，应用、撤销和重做原版方块方案 |
| [ArcartX 附属 1.1.0](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.2.0/TerraWeaveArcartX.jar) | 配合服务端 ArcartX 部署、撤销静态模型摆件 |

## 插件一览

在「工具 → 插件 → 从文件安装或更新」选择下表的单独下载文件，或选择合集里多个 `.twplugin.json`，安装后点「启用」。桌面包的 `plugins/` 也提供七个功能与示例插件的安装文件。

| 工坊插件 | 能做什么 | 从哪里开始 |
| --- | --- | --- |
| [Codex 1.5.0](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/codex-workbench.twplugin.json) | 用本机 Codex 登录操作工坊，继续历史会话，查看工具活动、后台运行和未读结果。 | 点「使用」打开 Codex 面板。可在「布局」调整面板位置。 |
| [AI 聊天 · Agent 1.13.1](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/ai-chat.twplugin.json) | 连接 GPT、Gemini、Claude、DeepSeek、通义千问、智谱、Kimi、OpenRouter、Ollama 或自定义服务。支持参考图、全局会话和工坊工具。 | 点「设置」填写模型连接，再点「使用」。在面板里选「Agent」操作工程。 |
| [建造设计 1.1.2](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/build-design.twplugin.json) | 按建筑占地选址，采样地形，核对草稿的结构、通行和接驳。附建造规则与参考。 | 选中规划或草稿后请 AI 选址或验收。也可在「AI 聊天 · Agent」里选相应工作流。 |
| [地形设计 1.1.0](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/terrain-design.twplugin.json) | 从平地或预设起稿，用笔划塑形、找平、平滑、涂材质和配置植被。按修订生成俯视预览，并导出可导入草稿的地形片段。 | 请 AI 通过 MCP 创建设计、反复预览，再把选中的片段导入对应规划的草稿。 |
| [建筑模板导入 1.2.1](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/building-templates.twplugin.json) | 导入 WorldEdit 的 `.schematic`、`.schem` 和 Litematica 的 `.litematic`，保留支持的盔甲架、箱内物品和告示牌数据。 | 打开目标草稿，给 AI 模板文件路径和摆放原点，或使用草稿属性里的导入入口。 |
| [Blockbench 模型库 1.2.1](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/model-library.twplugin.json) | 导入 `.bbmodel`，预览动画并管理摆件。在三维视口移动、旋转、缩放，并可导出 ArcartX 静态摆件。 | 从「文件 → 模型库」导入，再在视口用「选择」工具编辑摆件。 |
| [布局导入示例 1.0.0](https://github.com/xuanmomo233/TerraWeave/releases/download/v1.3.1/layout-example.twplugin.json) | 示例插件，注册 `.twlayout` 方块布局格式和用于查询格式的 MCP 工具。 | 给开发者参考。启用后请 AI 查看格式，再将布局文件导入草稿。 |

**模组服地图预览** 按需从合集的 `mods/` 安装对应适配，再把自己的模组和依赖 JAR 放入工坊模组目录。安装了 Every Compat 时，原模组方块和联动方块使用各自对应的适配。查阅[已验证的模组及具体渲染内容](#已验证的模组预览)。

本版合集中的 Every Compat、FramedBlocks 和 Supplementaries 适配均为 **1.0.1**。已安装旧适配时，从文件安装对应新版即可继续使用原有资源配置。

| 适配范围 | 可独立安装的插件 |
| --- | --- |
| 特殊外观与联动 | Supplementaries、FramedBlocks、Every Compat、Rechiseled、Rechiseled: Create |
| 建筑、家具与装饰 | Architects Palette、Beautify!、Create、Create Deco、Decorative Blocks、Doday、Doomsday Decoration、Farmer’s Delight、Handcrafted、Refurbished Furniture、Twigs |
| Macaw’s 系列 | Bridges、Doors、Fences and Walls、Furniture、Lights and Lamps、Paths and Pavings、Roofs、Stairs、Trapdoors、Windows，各有独立适配 |

材质包、光影、二维规划和基础三维由工坊提供。需要把施工方案写进游戏世界时，使用下载表里的服务端桥接和 `world_writer`。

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

工坊支持打开含模组方块的 Minecraft Java 版存档，包括 Forge 和 Fabric 世界。每个模组的预览适配是单独的工坊插件，从「工具 → 插件 → 从文件安装或更新」选择对应的 `.twplugin.json` 后启用。源码目录下可运行 `npm run build:plugins`（在 `workbench` 内），从 `workbench/plugins/mods` 获取生成的插件包。

从「文件 → 世界存档来源」选择存档。用「视图 → 渲染设置 → 打开模组文件夹」把对应版本的模组和依赖 JAR 放进 `assets/mods`，再点「扫描模组」。查看扫描报告后，在列表启用所需资源并保存。重扫保留已选资源和加载顺序。适配插件在所有工程统一启用，工程分别保存资源加载顺序。Every Compat 的联动方块由 Every Compat 插件处理，联动模组的 JAR 作为依赖读取；要预览联动模组自己的方块，再启用它自己的适配。插件包只包含工坊适配，模组和依赖 JAR 由用户提供。

从 `.schem` 或 `.litematic` 导入带模组方块实体的数据时，可更新到「建筑模板导入」1.2.0，以便使用已启用适配的外观解析。

### 已验证的模组预览

下表以 Java 1.20.1 的实际 JAR 为主，列出已验证的模型和存档外观范围。

| 模组 | 已验证的预览内容 |
| --- | --- |
| Doday 1.1.2 | 108 个注册方块的代表状态、模型和贴图 |
| Doomsday Decoration 1.1.2 | 使用 `doomsday_decoration` 命名空间的方块模型与贴图，已用原版 JAR 验证木箱预览 |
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

Premium Wood 使用 1.20.4 JAR 验证资源。Timber Frames 的 Alpha 和 Beta 形状使用 2.0.0 验证。联动方块的注册名和基础模型可在[模块映射](workbench/plugins-src/mods/everycompat-modules.mjs)中查看。

</details>

其他模组提供标准方块状态、JSON 模型和贴图时可尝试加载。由模组代码生成的模型、容器内容和动画需要相应的专用渲染适配。[更多加载与预览说明](workbench/SDK.md#插件与-mcp-使用指南)

## Blockbench 模型与动画

从「文件 → 模型库」导入 Blockbench 4.x 或 5.x 的 `.bbmodel`。支持立方体、多边形网格、分组枢轴和嵌入或同目录 PNG。动画下拉框可播放位置、旋转和缩放关键帧，支持线性、阶梯、Catmull–Rom 和贝塞尔曲线。关键帧可用 MoLang 的动画时间、数学函数和变量驱动。依赖游戏实体状态的表达式、效果轨道和特殊骨骼求值会显示提示。已有工程模型会从留存的 `.bbmodel` 恢复可播放的表达式轨道。

选择一个模型和动画，填写世界 X、Y、Z、朝向与缩放，然后添加摆件。也可先在三维中选择方块，再用其顶面中心放置模型原点。摆件可以关联规划，随该规划及其图层显隐。模型原文件、贴图副本和摆件保存在工程的 `models` 目录并随工程备份。摆件可用于工坊三维构图和截图。游戏端使用需要匹配的资源包和模型部署。

在三维视口用「选择」工具点中摆件，即可继续拖动移动轴、旋转环和缩放柄。也可在模型库用「在三维定位」找到摆件并编辑。旋转绕竖直轴，缩放保持比例。点「保存」提交调整，或按 Esc 取消。

服务端使用 ArcartX 时，可以在模型库点击「导出 ArcartX 摆件」，把当前世界的静态摆件、Blockbench 模型和贴图打成一个包。安装独立的 TerraWeaveArcartX 附属插件后，AI 可通过 `world_writer` MCP 查找目标世界、批量部署和撤销。玩家用 ArcartX 客户端加载导出包内的配套资源。[安装与导入步骤](workbench/SDK.md#arcartx-静态摆件)

- `workbench/`：桌面端、Codex 工具、Paper 桥接源码与测试。
- `workbench/project-state/workbench/planning.json`：规划图层、区域多边形、路线、地点和最近 40 步规划撤销。
- `map-view.json`：上次地图中心、比例和旋转角；`map-cache/`：最多 192 个可重建地形图块。
- `workspace.json`：工程及已有局部数据目录。
- `regions/`、`snapshots/`：内部版本描述与按内容去重的方块数据，不直接作为区域列表。
- `drafts/`、`history/`、`captures/`：设计草稿、实际世界修改记录、保存的预览图。
- `test-server/`：Paper 1.20.1 测试服。Java 1.20.1 客户端连接 `127.0.0.1:25573`。

当前源码的离线读取器支持 [1.20.1 至 26.4 的 24 个 Java 正式版](workbench/minecraft-version.js)的 Anvil 区块，支持 GZIP、Deflate、无压缩、LZ4 和外置区块。26.3 和 26.4 的紧凑方块调色板各自使用对应版本的官方方块默认值。开发工程可通过 `TERRAWEAVE_STATE` 指向独立工程目录。移动程序时保留 `tools` 和 `assets`，并更新本机的 MCP 路径。

也可只读导入 Java 1.12.2 服务器存档。在「文件 → 世界存档来源」选择世界目录或仅含 `.mca` 的目录，选择主世界、下界或末地。工坊把旧版原版方块 ID 与元数据映射为现有模型，用于 Y 0 至 255 的地图和三维预览。旧版模组的自定义数字 ID 会标为未映射。预览使用工坊的现代原版资源，依赖邻块推导的旧版外形可能与游戏中有差异。需要写回服务器时可另装独立桥接。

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
| 画笔 / 橡皮 | P / E。左键点击或按住拖动，松手保存整笔。画笔按住 Shift 起笔可替换原方块，一次撤销可撤掉整笔 |
| 视角 | 右键旋转，中键平移，滚轮缩放；Alt+左键也可旋转 |
| 聚焦与方向 | F 聚焦当前摆件、方块或选区；7 俯视，1 北向，3 东向；G 网格 |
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

## 插件管理

打开「工具 → 插件 → 从文件安装或更新」，可一次选择多个 `.twplugin.json`。按名称或 ID 搜索并筛选状态后，可勾选多个插件一起启停。插件在工坊中安装一次即可供所有工程使用。新安装的插件默认停用，升级保留启用状态。

工坊的共享插件库位于主数据目录的 `plugins/`。首次升级时会合并原工程和已登记工程的安装记录，同一插件保留较高版本，任一工程曾启用的插件会保持启用。AI 模型配置与会话由所有工程共用，模型摆放和草稿保存在各自工程中。工程备份和恢复只处理工程数据。

安装包、单独下载文件和使用入口见[插件一览](#插件一览)。历史城墙草稿可继续打开和编辑。

停用或卸载模型库会收起管理入口，已摆放的模型继续出现在场景和截图里。停用或卸载模板导入后，已经导入的方块、容器内容、告示牌文字和盔甲架留在对应草稿里。

### 工程聊天和外部 AI

在「工具 → 插件」安装并启用 [AI 聊天插件](workbench/plugins/ai-chat.twplugin.json)。点「使用」打开聊天，点「设置」直接修改模型连接参数。聊天标签默认位于右栏。在「布局 → 插件面板位置」选择左栏、右栏或底栏，工坊会记住该工程的选择。底栏中的聊天标签与编辑历史、预览图片等记录标签并排。

规划树支持搜索图层、规划和草稿，按方向键浏览，按 Enter 选中规划。图层及含草稿的规划均可点名称前的箭头独立折叠，按工程记住状态；搜索时临时展开匹配分支。分隔条获得焦点后可用方向键调整面板宽高，按住 Shift 加大步长。三维属性可以按组折叠。

视口工具平铺在视口上方，可直接点选；窄窗口会换行。相机移动速度和滚轮灵敏度由所有工程共用，更改后自动保存在工坊主数据目录，重启后继续生效。

聊天输入框上方显示本轮使用的规划或草稿名称。点击规划可在地图中定位，点击草稿可查看差异。阅读历史回复时可以展开工具记录，后续回复会在对话末尾继续更新。

首次打开聊天时，在「模型连接」选择服务商、填写模型 ID 和所需密钥，点「使用此模型」。之后可点聊天顶部的模型名称重新配置。支持 GPT、Gemini、Claude、DeepSeek、通义千问、智谱、Kimi、OpenRouter、Ollama 和自定义服务。服务商、模型、接口地址和手填的 API Key 保存在工坊主数据目录的全局配置文件 `plugins/ai-chat-settings/connection.json`。其中 `key` 是明文，可以直接编辑。留空时可使用服务商环境变量；更换服务商、接口地址或协议时需填写对应密钥。勾选「附当前三维图」会把本次截图发送给选定模型；选择「Agent」后，模型可连续读取当前工程、创建或编辑草稿、预览和导出，工具记录会显示每步结果。选择「聊天」只进行对话。点击「附图」、粘贴图片或拖入输入区均可添加参考图，支持多选和仅发送图片。上传的图片会随消息存入全局会话，可点开查看或再次附加。附件按原文件的格式和分辨率分块传输，缩略图只用于面板预览。模型服务自身的格式、数量与请求大小要求仍然适用。模型需支持所选能力。

聊天面板顶部的「＋」新建会话，点击旁边的会话名称可搜索、切换、重命名或删除会话。所有工程共用一份会话历史，保存在工坊主数据目录的 `plugins/ai-chat-settings/sessions.sqlite`。升级时，每个旧工程的 `ai-chat.json` 中仍保存的对话会各自导入一次。切换工程后可以继续同一会话，消息标明当时的工程，工具操作当前工程。要单独备份全局聊天记录，可以在关闭工坊后复制该数据库。

内置 Agent 会从当前工程的 MCP 工具清单发现已启用的插件工具。启用「建筑模板导入」后，可以提供模板的本地路径、目标草稿和世界坐标，让 Agent 将模板导入草稿。插件停用后，其工具会从 Agent 的工具清单消失。

启用「地形设计」插件后，AI 可从空白画布、种子预设或灰度 PNG 高度图开始。把地形方案打开为工程后，地图和三维直接读取工程内的地形图块，编辑会保存为该工程的地形修订。需要在 Minecraft 使用时，可单独导出指定修订。 [地形设计工具用法](workbench/SDK.md#自动生成地形)

### Codex 面板

在「工具 → 插件」安装并启用 [Codex 插件](workbench/plugins/codex-workbench.twplugin.json)，点「使用」打开可停靠的 Codex 面板。它启动本机 Codex App Server，沿用本机 Codex 的登录、订阅和用量。未登录时先在 Codex 客户端登录，再点「重新连接」。可执行文件默认从本机查找，也可用 `TERRAWEAVE_CODEX_CLI` 指定路径。

面板读取同一本机 Codex 登录下的会话记录。「当前工程」按工程数据目录匹配，「TerraWeave 工作区」按工坊源码目录及仓库根目录匹配。打开一条历史会话后可继续原线程，新增消息会保存在同一条本机会话中。当前工程的工坊工具在此面板内随会话可用。

右键点击会话标题，或点击会话旁的「⋯」，可置顶、取消置顶、重命名、归档或永久删除本机会话。「归档」可查看并恢复已归档的会话。置顶和上次打开的会话按工程保存在本机。切换会话时，任务会在后台继续。「运行中」只显示当前范围内正在执行的会话。后台任务完成或失败后，对应会话会显示未读圆点，打开该会话后清除。右键编辑自己发送的消息后会从该处开启新会话，保留原会话和更早的上下文。

输入框支持选模型和推理档位、添加或粘贴图片、在任务运行中补充要求或停止任务。工具调用、任务进度、命令输出和文件差异默认折叠，可逐项展开查看。可右键复制消息或引用，窄面板的表格会按条目排版。Codex 直接通过当前工程的 `map_workbench` MCP 查地图、编辑草稿和调用已启用的插件。需要采用建造规范时，可在任务中让 Codex 使用建造设计插件的指南。服务器写入继续使用独立的 `world_writer`。

在「工具 → 插件」从文件安装并启用 [建造设计插件](workbench/plugins/build-design.twplugin.json)。选中规划或打开草稿后，可以直接对工坊内置 Codex、已连接工坊 MCP 的独立 Codex 或 Agent 说「验收当前草稿，列出问题坐标，先别修改」。AI 会按任务需要调用验收、选址和采样工具。内置 Codex 的「工作流 → 建造设计」可以把任务填到输入框，确认内容后再发送。Agent 也可以选用工作流，为本次请求加载对应建造规则和 Skill。

需要让某个工程默认采用自定规则时，将[规则内容](workbench/plugins-src/build-design/AGENTS.md)合并到工程的 `AGENTS.md`，并把 [Skill 正文](workbench/plugins-src/build-design/SKILL.md)和[参考资料](workbench/plugins-src/build-design/reference.md)放入同一个 `.agents/skills/terraweave-build-design/` 目录。插件工具也可从外部 MCP 客户端按需调用。

从工程列表选择「打开工程目录」，在该目录放置 `AGENTS.md` 和 `.agents/skills/<技能目录>/SKILL.md`。Agent 每次收到任务时都会读取当前工程的 `AGENTS.md`，查看技能清单，并在任务匹配时读取技能正文及其引用的目录内资料。会话可跨工程查看，Agent 仅使用当前工程的规则、技能和会话上下文。普通聊天模式继续使用全局会话记录。

外部 AI 客户端配置一次 MCP 后，日常使用工坊无需额外连接操作。连接后先调用 `get_working_context` 核对工程、所选规划及草稿修订。多人同时编辑时，给 `edit_draft` 传入 `expected_revision` 检查修订冲突。[客户端配置说明](workbench/SDK.md#配置-codex)

### 开发插件

包清单使用 `schema: 1`。用 `api_version: 1` 声明所需接口版本，省略时沿用版本 1。工坊在安装前校验兼容性。`version` 是插件自己的三段版本号，`id` 在更新时保持一致。插件包支持声明式构件、城墙材质预设和 JavaScript 代码。

代码包使用 `kind: "code"`，`source` 放入导出 `activate(api)` 的单文件 JavaScript 模块。工坊在独立 Worker 中运行代码，代码拥有应用账户的 Node.js 权限，请安装自己信任的包。停用、卸载和更新会注销该实例注册的入口；可导出 `deactivate()` 释放插件资源。核心工具优先，插件工具名应使用独立前缀。

- `api.registerTool(定义, 处理函数)` 注册 MCP 工具。处理函数接收参数和工程上下文，可返回可序列化结果。
- `api.registerHostRead(定义, 操作名)` 可为插件注册宿主提供的只读分析工具。工坊按已知操作清单执行，操作使用当前工程的数据。
- `api.registerAgentWorkflow({id,title,requires,readOnly,tools,instructions})` 注册可在 Agent 输入框选择的单次任务。只可引用本插件的工具，工作流提示和工具仅在手动选择的那次 Agent 任务中开放。
- `api.registerPanel({id,title,html},handle)` 注册可停靠的工程面板。界面通过 `parent.postMessage({type:'tw-panel',id,event},'*')` 请求本插件，宿主用同一请求 ID 返回 `tw-result`。处理函数接收事件和绑定的工程上下文。将需要凭证的网络请求放在插件 Worker 中。 [聊天插件源码](workbench/plugins-src/chat-extension.mjs)
- 有设置界面的插件可为一个已注册面板声明 `settings: true`。启用后，插件管理窗口会显示「设置」。宿主打开该面板并发送 `{type:'tw-open-settings'}` 消息；面板验证 `event.source === parent` 后打开自己的参数编辑器。参数校验与保存由插件负责。
- `api.registerImporter(['.twlayout'], 解析函数)` 注册模板格式。解析函数接收 `path`、`origin`、`include_air` 和 `minecraft`，返回 `blocks`、`blockDetails`、`stands` 和 `summary`。工坊验证结果并写入草稿。文件选择器按已启用的导入器显示格式。

可以直接安装[布局示例插件](workbench/plugins/layout-example.twplugin.json)，启用后在草稿中导入[示例布局](workbench/plugins-src/example.twlayout)，也可调用 `layout_example_formats`。修改[入口源码](workbench/plugins-src/layout-example.mjs)和[打包配置](workbench/tools/build-extensions.mjs)里的版本，在 `workbench` 运行 `npm run build:extensions` 生成新包。[模板插件入口](workbench/plugins-src/template-extension.mjs) · [模型库插件入口](workbench/plugins-src/model-library-extension.mjs)

普通草稿的预览、编辑和导出由工坊负责。启用的生成器出现在 MCP 工具清单。先调用生成工具获得检查结果，再使用返回的 `apply_token` 保存草稿。工程、存档或草稿修订变化后需要重新检查。

以下插件在规划首点的地面上放置一个两格石墩。

```json
{
  "schema": 1,
  "id": "stone_pier",
  "title": "石墩试样",
  "description": "在规划首点放置石墩",
  "kind": "stamp",
  "blocks": [
    {"x": 0, "y": 0, "z": 0, "state": "minecraft:cobblestone"},
    {"x": 0, "y": 1, "z": 0, "state": "minecraft:stone_bricks"}
  ]
}
```

城墙预设使用 `kind: "wall"`，用 `palette` 提供 `foundation`、`wall`、`pier`、`coping` 四个方块状态。生成器由工坊执行，插件数据通过普通草稿流转。

## Codex 接口

从可信任的源码根目录启动独立 Codex 时，项目的 `.codex/config.toml` 提供 `map_workbench`。在其他工程中连接工坊时，可按 SDK 配置该 MCP。启用插件后，新会话会发现新增工具。独立 Codex 的现有会话若仍显示旧清单，可在同一工程新建会话。

- 总览与导航：`world_map_info`、`world_map_tile`、`world_surface_at`、`open_map`、`browse_world`、`open_plan_detail`。
- 全景三维：`world_scene_info`、`world_model_tile`、`open_world_scene`、`get_scene_view`、`capture_world_scene`、`inspect_captured_scene`。`get_scene_view` 读取用户当前相机；`capture_world_scene` 未指定角度时保存当前视角。全景及精细窗口截图均支持 `show_invisible` 控制屏障图标。`world_volume_tile` 仅作为粗体块空间分析接口，不用于实景画面。
- 当前三维视图可用 `set_scene_camera` 设置世界坐标 `position` 和 `target`，并用 `expected_view_id` 校验当前标签。`get_scene_lighting` 可读取当前模式和光影状态。`set_scene_lighting` 支持 `day_time`、`pack`、`night_vision` 和 `low_power`，其中 `day_time: null` 恢复跟随存档时间。「场景光照 → 低配光影（预烘焙）」使用已选光影包，在固定范围内复用它生成的阴影图。更换光影包、时间、地形或移到新的阴影范围时重建。反射等随视角变化的效果仍由光影包绘制，截图保留指定尺寸。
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

`map_workbench` 负责读取存档、规划、预览和导出。`world_writer` 把固定修订交给目标服的桥接，按批次保存请求和回执。失败后可用原操作 ID 续接。

| 服务器核心 | 选择的桥接 | 写入范围 |
| --- | --- | --- |
| Paper、Purpur | 现代桥接 `TerraWeave.jar` | 共享方块、容器和盔甲架写入逻辑，告示牌使用服务端提供的组件接口 |
| Mohist 混合端 | 同一份 `TerraWeave.jar` | 1.20.1 可通过原生 NBT 适配读写标准容器和告示牌。模组自定义方块实体需要各自的适配 |
| 纯 Spigot / CraftBukkit | 同一份 `TerraWeave.jar` | 1.20.1 两种核心均已实服验证写入、撤销、重做与容器数据冲突保护 |
| Folia | 同一份 `TerraWeave.jar` | 1.20.1 build 17 已验证跨区块方块和模板细节的写入、撤销、重做与冲突保护。模板保留盔甲架姿势和装备、箱内物品、双面告示牌文字和格式 |
| 1.12.2 Bukkit 兼容端 | 独立的 `TerraWeave-1.12.2.jar` | 原版数字方块 ID 和元数据 |
| 纯 Forge / Fabric | 第三方桥接接口 | 由对应服务端实现方案写入和撤销 |

现代桥接的 `TERRAWEAVE_WRITE_BRIDGE` 指向 `plugins/TerraWeave`，旧版桥接指向 `plugins/TerraWeaveLegacy`。在 Folia 上，通过 `world_writer` 提交工坊导出的方案。带模板细节的目标服应在心跳中报告 `region_threaded: true` 和 `template_details: 1`。施工使用已生成的区块，方块写入关闭物理更新。[安装、能力检查和验收范围](workbench/SDK.md#安装-terraweave-插件)

现代桥接 **1.7.0** 增加了 26.4 方案和新版 Folia 的区块保存适配。可在 `workbench` 用 PowerShell 7 运行 `./tools/build-server.ps1` 生成桥接 JAR。[实服兼容矩阵](workbench/SDK.md#当前源码的实服兼容矩阵)

Minecraft 1.12.2 有独立的 `TerraWeave-1.12.2.jar`，支持普通原版方块的写入、撤销和重做。使用 `workbench/tools/build-server-legacy.ps1` 构建，并将写入 MCP 指向目标服的 `plugins/TerraWeaveLegacy`。[1.12.2 桥接安装指南](workbench/SDK.md#安装-1122-桥接)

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

首次运行界面、材质或离线光影测试时，在 `workbench` 目录执行 `npm ci` 和 `npx playwright install chromium --only-shell`。Linux 环境缺少浏览器系统依赖时可使用 `npx playwright install --with-deps chromium --only-shell`。界面测试还需先执行 `npm run build`，并在工坊中配置可读取的存档、保留至少一个区域。

三个脚本默认使用项目的 Playwright 和配套的无头 Chromium。需要指定路径时，可单独设置环境变量 `TERRAWEAVE_PLAYWRIGHT` 指向 Playwright 模块入口文件（如 `index.mjs`），或用 `TERRAWEAVE_CHROMIUM_EXECUTABLE_PATH` 指向 Chromium、Chrome 或 Edge 的可执行文件。

`npm run test:materials` 使用隔离场景复验原版和当前材质包的方块着色、特殊模型、贴图方向、加权变体与动画，并保存实际渲染图和检查报告。界面和材质测试的默认输出目录分别为 `packages/map-visual-qa` 和 `packages/material-visual-qa`，可用 `TERRAWEAVE_UI_QA_OUTPUT` 和 `TERRAWEAVE_MATERIAL_QA_OUTPUT` 分别指定。

跨版本审计可运行 `node tools/verify-vanilla-materials.mjs <客户端目录> <报告.json>`。客户端目录按 `1.20.1.jar` 等版本名放置 Mojang 原版客户端，脚本检查每版方块状态选出的模型、贴图与动画元数据。26.3 的玻璃和特殊方块可分别用 `npm run test:materials -- --glass-26.3` 和 `npm run test:materials -- --special-26.3` 出图复验。
