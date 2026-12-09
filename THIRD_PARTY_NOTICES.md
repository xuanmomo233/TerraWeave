# 第三方声明

本声明记录 TerraWeave（织境工坊）使用或随包分发的第三方组件。各组件的版权和许可由其权利人保留，并按原许可提供。项目的[源码可见许可](LICENSE)适用于 TerraWeave 有权授权的原创部分。

## Windows 发行包

AI 聊天插件内含 Marked 18.4.1，用于解析 Markdown。插件包保留了上游版权和许可全文。[Marked 项目](https://github.com/markedjs/marked)

| 组件 | 版本与许可 |
| --- | --- |
| Three.js | 0.187.0，MIT。版权及许可全文见[依赖许可文本](licenses/DEPENDENCIES.txt)。 |
| Tauri 前端 API | 2.12.5，Apache-2.0 或 MIT。许可全文见[依赖许可文本](licenses/DEPENDENCIES.txt)。 |
| Tauri、Rust 库及其依赖 | [依赖许可文本](licenses/DEPENDENCIES.txt)列出 `Cargo.lock` 锁定的 Windows x64 常规依赖、构建依赖及其上游许可文本。 |
| Node.js | 24.15.0。发行包在 `runtime/NODE-LICENSE.txt` 保留官方运行时和其内含组件的许可与版权声明。 |
| Microsoft Edge WebView2 | Windows 包包含微软签名的 Evergreen 引导程序，运行时由微软提供。微软的 WebView2 SDK 1.0.3800.47 x64 加载器随原生程序使用。见 [SDK 条款](licenses/WEBVIEW2-SDK-LICENSE.txt)、[SDK 第三方声明](licenses/WEBVIEW2-SDK-NOTICE.txt)和[微软 WebView2 分发说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。 |
| NSIS | 安装器使用 NSIS 3.13 构建。安装器组件的版权和许可见 [NSIS COPYING](licenses/NSIS-COPYING.txt)。 |

### MPL 2.0 组件的对应源码

下列链接提供锁定版本的上游源码包，可按其各自的许可取得、使用和再分发。织境工坊的 Windows 构建使用这些上游包。

- [cssparser 0.37.0](https://crates.io/api/v1/crates/cssparser/0.37.0/download) 和 [cssparser-macros 0.7.1](https://crates.io/api/v1/crates/cssparser-macros/0.7.1/download)
- [dtoa-short 0.3.5](https://crates.io/api/v1/crates/dtoa-short/0.3.5/download)
- [option-ext 0.2.0](https://crates.io/api/v1/crates/option-ext/0.2.0/download)
- [selectors 0.38.0](https://crates.io/api/v1/crates/selectors/0.38.0/download)

## Minecraft 与用户资源

> NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

Minecraft 的名称、标识及原版游戏资源归 Mojang 和 Microsoft 等相应权利人所有。工坊在本机读取或按需获取版本对应的原版模型和贴图。Windows 包附带用于存档兼容的 Minecraft 方块状态数据及由版本报告生成的转换目录。这些资料的适用条款以相应权利人的许可为准。[Minecraft EULA](https://www.minecraft.net/en-us/eula) · [Minecraft 使用指南](https://www.minecraft.net/en-us/usage-guidelines)

用户导入的地图、Blockbench 模型、材质包和光影包由各自的权利人授权。导入工坊、保存工程或导出地图时，相关素材的原许可继续适用。

旧版 WorldEdit `.schematic` 导入和 1.12.2 存档预览使用 [PrismarineJS/minecraft-data 方块 ID 映射](https://github.com/PrismarineJS/minecraft-data/blob/0a9bada15dbbdf34f0d11f2a77b0586df02760f4/data/pc/common/legacy.json)。[映射源码](workbench/tools/schematic-legacy-blocks.mjs)保留上游 MIT 许可全文。装饰模组及其依赖由用户自行提供，适用各模组的原许可。
