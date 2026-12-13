# RSNote 操作与 CLI 对照

从 `rsnote --help` 查入口，用 `rsnote schema` 查可批量编辑的字段，用 `rsnote build --help` 等子命令帮助查具体参数。下表省略命令开头的 `rsnote`。拖动、选中、缩放、镜头和窗口布局等交互只列出对应的数据操作。

## 工程和声音

| 操作 | CLI |
| --- | --- |
| 新建、打开、另存、恢复 | `new --game 26.1.2`，小样加 `--template sample`。用 `inspect` 读取，写工程用 `--out 新.rsn`。原位修改用 `--in-place --revision`，可用 `undo`、`redo` 切换最近两版 |
| 最近工程 | `projects list [--search 关键词]` 按名称或路径筛选，`projects add 文件.rsn` 登记已有文件，`projects forget 文件ID --confirm` 仅移除记录 |
| 本机草稿 | `projects draft 文件.rsn` 用新 ID 写入独立草稿，`drafts` 查看草稿，`recover 草稿ID --out 恢复.rsn` 导出副本 |
| 工程参数、标记和循环 | `edit --ops` 的 `project`、`mark.*`、`view`，也可用 `adapt loop` 设置循环 |
| 轨道、分组、片段、音符和长音 | `edit` 的 `track.*`、`clip.*`、`note.*`。用 `track.set` 的 `group` 分组，传 null 解除。轨道默认音色用 `track.set`，已有音符换声用 `note.set`。用 `triggers` 查补触发 |
| 试改与试听 | `propose` 生成建议，`play`、`triggers`、`export` 可加 `--proposal`，确认后用 `apply` |
| MIDI、NBS、原曲和歌词 | `import` 新建或 `--into` 导入。原曲可加 `--lyrics 歌词.lrc` 同步导入歌词。用 `edit` 的 `reference.clear`、`lyrics.set` 清理或替换，`export` 输出 WAV、MIDI、NBS |
| 体检、适配、原曲处理 | `adapt health/import/fit/ref/preview`，速度和移调见 `adapt --help` |
| 分离、扒谱和参考轨 | `stems --stem … --analyze --json`、`adapt analyze/prompt/write`，参考轨写入后可用常规音符操作校正 |
| 音色槽与存档资源包 | `voices`，`samples catalog/list/add/rename/remove/original/preview/pack/import/install`。仅 install 写入目标世界 |
| 人声、音效、舞台 | `cues list/add/set/remove/preview`，`stage list/edit/export`。实体线路配合附加演出用 `build bundle` |
| 作品库、改编与分享 | `community add/list/show/preview/download/open/favorite/collect/comment/publish/remove`。远程操作需显式指定连接，发布和移除需确认 |

## 游戏资源

| 目的 | 命令 |
| --- | --- |
| 查本机默认来源和已缓存版本 | `rsnote assets status` |
| 检查某个工程版本，不联网 | `rsnote assets status 26.1.2 --json` |
| 查官方正式版 | `rsnote assets list` |
| 下载音色和预览材质，保留默认来源 | `rsnote assets cache 26.1.2` |
| 切换无版本工程默认来源 | `rsnote assets use 26.1.2`，也可用 `local` 或 `builtin` |
| 改工程目标版本 | 用 `edit` 执行 `[{"op":"project","gameVersion":"26.1.2"}]` |

指定版本的 status 返回请求的 `gameVersion` 和实际试听来源 `version`。缺音色见 `missing`，资源包格式 `packVersion` 优先读取缓存，再查内置版本表。`missingSupportTextures` 只列缺失的线路支撑材质。要检查某份蓝图里的全部材质，用 `build preview`。

## 建造和预算

| 操作 | CLI |
| --- | --- |
| 查看工程布线设置 | `inspect` 顶层的 `buildRouting`、`buildSupport`、`buildLayout`、`buildWidth` 含缺省值。`inspect --full` 的 `project` 保留原有字段，不补写缺省值 |
| 保存工程布线选项 | `build configure 工程.rsn --routing group --support bricks --layout snake --width 48 --out 新.rsn`，至少一项，可指定 `--revision` |
| 试算、试听、应用达标方案 | `optimize` 返回全曲预算。用 `--preview minimal --out 试听.wav` 可试听未达标方案，可加 `--start`、`--end`。用 `--apply` 只另存达标工程。两种操作均可指定 `--blocks` 音符盒上限和 `--protect` 保护轨 |
| 校验、诊断、清单和差异 | `build check/diagnose/plan/diff`。检查 `valid`、`issues`、实际 `layout` 和 `lanes` |
| 材料、分层、调音 | `build materials/layers/tune`，可导出 CSV，后两者支持 `--layer Y` |
| 三维预览、空间试听 | `build preview --out 预览.html`，`build listen --at X,Y,Z --radius 48 --out 试听.wav` |
| 结构、投影、施工与交付 | `build export` 输出 NBT、多片 ZIP、Litematic、Schem、mcfunction 等，`build bundle` 从工程打包结构、投影和配套资源 |

四项设置分别按显式参数、工程字段、缺省值取值。缺省为按轨布线、石头支撑、折返。未指定宽度时，折返自动推荐宽度，最低 48 格，直线默认 48 格。可用 `--width 48` 固定宽度。生成范围和延音模式只用于本次生成。已导出的清单固定布线，不接受重新配置。分线里的轨号和音色索引从 0 开始，编辑命令的轨号从 1 开始。

完整示例见[命令行](命令行.md)、[工程命令](工程命令.md)、[优化](优化.md)和[随安装包提供的 Skill](../app/skills/rsnote/SKILL.md)。
