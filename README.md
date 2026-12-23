<img src="app/ui/rsnote.svg" alt="RSNote" width="84">

# RSNote

RSNote 是一款面向 Minecraft 音符盒创作者的离线桌面编曲工具。左侧选音轨，中间写音或编排片段，下方画力度，顶部查看全曲。横向一格是一红石刻，按标称速度为 0.1 秒。

## 可以做什么

- **同步工程**　从任意目录用 rsnote 写出的工程都会进入首页。打开「全部工程」搜索名称或路径。编辑器可跟随磁盘上的有效修改，有未保存的本地编辑时会保留两边版本供选择。
- **核对红石**　通过「视图」中的「同刻触发明细」逐组查看音符盒底座和调音次数。

- **写音与编排**　25 个调音值，20 种原版音色。每种音色都有固定颜色、乐器图标、代表底座方块和中文名称。支持混合音色、参照音、框选、移动和拆分。力度在琴卷帘下面直接画，用录音或头颅时会变成游戏里的响度。
- **听辨与调整**　自然、延音、渐弱和轮奏可展开查看实际触发。支持多轨独奏、循环、参考原曲、LRC 歌词和手动标记。
- **安全试改**　圈定试听范围，选择轨道与完整音符或片段，调整红石刻和调音次数。可对比改前改后，采用或放弃整组改动。支持撤销、自动备份、历史版本及带版本校验的外部建议。
- **文件交换**　读写 .rsn、MIDI、NBS，导入参考音频和 .rsnp，导出 WAV。支持深浅主题和一体化窗口栏。

## 从音乐到游戏

在首页点《山谷来信》的「打开示例看看」，点右下角「放进游戏」，预览可听轨的完整线路并查看[材料清单](docs/建造.md)。分线可选按音轨、同刻复用、按音色或按分组。按分组时，未分组的音轨各自独立。

默认按音轨分线、蛇形布线，以石头支撑。宽度优先用本次指定值，其次用工程已保存值。两者都没有时，蛇形布线从 48 格起自动推荐，长曲会适当加宽以减少折返和启动等待。改好后点「保存到工程」，再按 Ctrl+S 写入文件。

选择「交付包 · 结构与演出」并导出，解压可得到原版结构、投影和说明。自定义音色随 resources.zip 提供。用「添加音轨」加入[人声与电子音效](docs/人声与音效.md)后，交付包会附带只播放附加声音和舞台效果的数据包。

- 在首页点「还原一首曲子」、选「文件 → 还原一首曲子…」或直接拖入 MIDI、NBS、原曲音频或 LRC。乐谱可和原曲、歌词一起导入，选轨配器后可叠听并调整原曲偏移。点原曲轨头的「…」可[分离声部](docs/分离.md)。
- 右键时间尺或打开「编辑 → [整曲变速与移调](docs/适配.md)」。选「声音 → 音乐体检」检查整个工程并定位问题。用外部工具转谱后可导入 MIDI/NBS，或直接写音。
- [管理音色与安装到存档](docs/音色.md) · [三维工作台](docs/建造.md) · [原版材质](docs/材质.md) · [自动布线](docs/线路.md) · [施工导出](docs/施工导出.md)
- [工程 CLI](docs/工程命令.md) · [可选数据包演出](docs/演出.md) · [作品库与自托管分享](docs/分享.md)

## 安装与自动更新

从 1.3.0 起，首页「设置」或编辑器「文件 → 设置」可以选择默认保存目录、切换主题和控制自动更新。启动后会检查并下载匹配的正式版。更新包通过发布清单签名与 SHA-256 校验后，点击「立即更新」才会退出。Windows 安装版会自动升级重启，Mac 通过系统安装器完成授权。旧版本需先手动升级一次。

「文件 → 打开工程所在文件夹」可以定位保存的工程。

从 [GitHub Releases](https://github.com/SquirrelSong5/RSNote/releases/latest) 下载对应的安装包，并使用同页的 SHA256SUMS.txt 核对文件。

| 电脑 | 文件名末尾 | 安装与快捷方式 |
| --- | --- | --- |
| Windows x64 | `-x64.exe` | 默认优先 D 盘，创建开始菜单入口，可在组件页取消桌面快捷方式 |
| Mac · Apple 芯片 | `-arm64.pkg` | 安装到「应用程序」，可在「安装类型」中自定义桌面链接 |
| Mac · Intel | `-x64.pkg` | 同上 |

Mac 可在苹果菜单的「关于本机」查看芯片。安装前请退出旧版。两个平台均默认添加桌面入口，同名文件会保留。Windows 安装包未签名，macOS 应用仅有临时签名，安装包未经 Developer ID 签名或 Apple 公证。系统可能提示来源未知或阻止安装。Mac 第一次打开被拦下时，按[Mac 第一次打开](docs/Mac首次打开.md)在「隐私与安全性」里点「仍要打开」放行一次。

标着「Pre-release」的是试用版，自动更新只推送正式版（Latest）。遇到问题可在软件里点「帮助 → 反馈问题」，会打开预填好版本和系统的 [GitHub Issue](https://github.com/SquirrelSong5/RSNote/issues/new/choose)，也可以复制内容发给作者。

在首页点「从空白开始写」后输入名称，**选择 Minecraft Java 版**。首次下载时从 Mojang 读取[版本清单](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)、资源索引、音符盒采样和客户端 JAR，校验后只缓存音色与方块贴图。可勾选暂不下载，离线使用合成试听。没装 Minecraft 也能创作。请使用你有权使用的游戏资源。旧版本缺失的音色用合成音色补齐，移植回游戏时请自行确认可用音色。

游戏版本随工程和草稿保存，在「文件 → 游戏版本」中更改。外部工程缺少对应缓存时不会自动联网。公开版附《山谷来信》，不附私人歌曲或游戏素材。

## 命令行与 Skill

安装程序将独立的 rsnote 命令加入当前用户 PATH。新开终端即可运行，无需安装开发环境。

```sh
rsnote doctor
rsnote new --game 26.1.2 --template sample --out demo.rsn
rsnote play demo.rsn
rsnote export demo.rsn --out demo.wav
```

在「帮助 → 让 AI 帮忙编曲或扒谱…」选择基础编曲或创作助手，再选择助手或共享目录，点击「安装 Skill」。命令行用 `rsnote skill install --target codex` 安装基础编曲，加 `--name rsnote-transcribe` 单独安装创作助手。详见[助手、安装目录及来源](docs/命令行.md#agent-skill)。

## 从源码运行

开发需要 Node.js 24 和 npm。构建 CLI 所用的 Node.js 26 由开发依赖提供。项目使用 Electron 和 Web Audio，编辑时无需联网。首次安装依赖与下载 Electron 运行时需要网络。

```sh
git clone https://github.com/SquirrelSong5/RSNote.git
cd RSNote/app
npm ci
npm test
npm start
```

**可选的本地素材包**。也可使用 Python 3.10 或更新版本从已有游戏安装生成素材。 当前适配 Minecraft Java 版 26.1.2 和资源索引 30。需要完整的客户端 JAR、assets/indexes/30.json 和对应的 assets/objects。使用默认游戏目录时，在 app 目录执行以下命令。macOS 可将 python 换成 python3。

```sh
python scripts/assets.py
```

自定义游戏目录时，按本机路径填写。启动器使用版本隔离时可用 --jar 单独指定客户端文件。

```powershell
python scripts/assets.py --game "D:\Games\.minecraft" --jar "D:\Games\.minecraft\versions\26.1.2\26.1.2.jar"
```

## 试写第一句

1. 在首页点击《山谷来信》的「打开示例看看」。空格播放，点击轨名切换声部，M 静音，S 独奏。
2. 点画笔旁的音色打开菜单。点扬声器试听，点音色更换当前整轨的音色。点网格写音，拖音符右边缘调整长度，右键擦除，在下方力度栏拖动调整轻重。
3. 切换到「编排」移动片段。按住 Ctrl 滚动滚轮左右缩放，按住 Alt 滚动滚轮上下缩放，拖动顶部全曲条快速移动。拖动右上角的「时间缩放」滑条，时间尺和谱面实时同步缩放。
4. 按 Ctrl+S（Mac 用 ⌘+S）保存 .rsn 文件。「文件 → 设置 → 自动备份未保存的修改」默认开启，只在本机备份，不改文件。关闭后，切换工程、返回首页或正常退出时仍会备份。改坏了可从「文件 → 历史版本」找回。

## 构建与测试

在 app 目录执行 `npm run pack` 生成当前平台的目录版，再用 `npm run installer` 创建安装包。Windows x64 输出为 `release/RSNote-win-x64/RSNote.exe`，macOS 为 `release/RSNote.app`。保留完整目录。构建脚本不会覆盖已有产物。

[GitHub Actions](https://github.com/SquirrelSong5/RSNote/actions/workflows/desktop.yml) 在 Windows x64、Apple 芯片 Mac 和 Intel Mac 上分别构建，并测试安装、启动、命令行和快捷方式。发版流程见[构建与测试](docs/构建与测试.md)。

[使用指南](docs/使用指南.md) · [创作术语](docs/术语.md) · [客户端架构](docs/架构.md)

## 许可与素材

本副本中有权授权的项目自有软件采用 [PolyForm Noncommercial 1.0.0](terms/PolyForm-Noncommercial-1.0.0.txt)，既有 [MIT 授权](terms/MIT-legacy.txt) 保留。详见[许可入口](LICENSE)。按[创作者额外许可](terms/CREATORS.md)，可发布自己的音乐、视频并变现。未获既有许可涵盖的软件商业化需[另行取得书面付费授权](terms/许可说明.md)。

第三方依赖遵循各自许可。仓库不包含游戏采样、方块贴图、私人录音、歌词、用户工程或本地素材包。公开版本提供原创八轨示例《山谷来信》，可直接在首页试听，或点「打开示例看看」改编。此项目为独立创作工具，与 Mojang 或 Microsoft 无隶属关系。
