# CLI 产品覆盖独立审查

## 当前工作树复核

下表命令省略 `rsnote` 前缀。旧版对照保留在文末。

| 要做的事 | 当前入口 | 验证 |
| --- | --- | --- |
| 导入前核对声部 | `import --dry-run` 逐行返回音数、越界与重复情况，默认跳过已有声部，可用 `--parts` 明确追加 | import-preview、reference-cli |
| 整组编排、整轨换声、批量改选区 | `edit` 的 `group.*`、`track.voice` 和 `selection.*`，操作字段见 `schema` | edit-batch |
| 找回旧版本 | 文件用 `history`、`undo/redo --steps`、`restore --to`，保留最多 32 步。窗口用 `desktop undo/redo`，两份历史独立 | cli-history、desktop-session |
| 接着当前窗口的进度做 | `desktop status` 查看选区和版本，`desktop snapshot` 导出含未保存修改的副本，`desktop view` 选轨、选区、缩放或折叠，`desktop edit` 按版本修改窗口中的谱面 | desktop-session |
| 查换音色的影响和演出限制 | `samples usage` 包含裁剪隐藏音，`show inspect` 返回锁定状态与时间换算 | usage-show |
| 设置界面和查看帮助 | `desktop settings/guide/shortcuts` 和 `skill read` | desktop-session、cli-coverage |

普通文件操作无需启动桌面端。桌面联动要求双方使用相同用户配置，编辑前取最新版本。试改提案聚焦音符，其他批量操作可先用 `edit --dry-run` 或另存副本。被用户锁定的演出对象仍由用户手动解锁，安装更新仍在窗口确认。鼠标悬停、拖窗和自由漫游等手势没有逐个命令。

在 app 下运行 `npm test` 后，另跑 `node tests/desktop-session.ts`、`node tests/cli-activity-ui.ts`。前者核对桌面命令表的每个操作，后者核对底栏 CLI 状态灯、键盘操作、两个开关、并发跟随和操作标记。可设 `RSNOTE_TEST_CLI` 指向打包的可执行文件。离线回归中外部原档、联网、真实社区和安装的限制见[覆盖登记](CLI覆盖.md)。

## 原始审查范围（修改前）


2026-12-16，RSNote 1.8.0，提交 `69db84a`。取样时工作树仅多出未跟踪的 `app/base.sha`，审查未依赖该文件。并行开发的 CLI 活动与发声图解不在快照内。下文路径相对 `app/`，命令省略 `rsnote`。

## 导入复核（快照之后）

原 P1 已在本地工作树修复。下节第 3、4 步保留旧版复现结果。现在执行 `import tracks.mid --into chosen.rsn --dry-run --json`，`parts` 按源行返回编号、名称、轨默认音色、音数、原版越界数、适配后重合数、最大取整偏移毫秒、是否已有和是否选中。原例第 2 行已有，默认只加第 1 行，写入后共 2 轨。显式指定 `--parts 1,2` 仍可得到 3 轨。

全部已有时，干跑返回 `addedTracks: 0`。提供有变化的原曲或歌词时只更新附件，无新增内容则 `noChange: true`，正式写入拒绝空变更。此前混合导入遇到部分重复直接报错，现在默认只添加缺失声部，并按参数更新附件。单独指定 `--voice` 不表示允许重复。匹配沿用界面的 partKey，比较导入源事件，不是音频相似度判断。

独立副本类型检查及 `node --test tests/import-preview.test.ts tests/reference-cli.test.ts` 通过，4 项覆盖 MIDI、NBS、逐行统计、显式选择、全重复、附件替换、空谱和原位失败保护。未运行桌面，预览字段按 `ui/score-import.ts` 核对。

## 旧版实测与复现（69db84a）

在 `app/test-output/audit69/app/` 的独立源码副本运行 Node 24.12.0、`node scripts/compile.ts` 和 `node --test tests/cli-coverage.test.ts`，使用隔离配置和临时目录，播放重定向到文件。仅用合成数据，无 Electron、安装、联网发布、真实游戏存档或用户输入。未跑完整 npm test、打包版、真实客户端或听感测试。界面行为按源码核对，未自动点击桌面。以下命令均可追加 `--json`，写入请选空目录和独立 RSNOTE_PROFILE。

1. `new --game 26.1.2 --out a.rsn`，再用 `edit a.rsn --ops ops.json --out b.rsn`。操作如下。

   ```json
   [
     {"op":"clip.add","track":1,"start":0,"end":20},
     {"op":"note.add","track":1,"t":1,"k":12},
     {"op":"track.copy","track":1,"name":"two"},
     {"op":"note.set","track":2,"start":0,"end":20,"transpose":3,"voice":"flute"}
   ]
   ```

2. `build bundle b.rsn --out deliver.zip` 成功，解压目录含 `structure.nbt`、`music.litematic`、`使用说明.txt`。这是纯原版小样，不要求附带资源包。
3. `export b.rsn --out tracks.mid` 报 2 次触发。`import tracks.mid --game 26.1.2 --dry-run` 仅报告 dryRun、out、project、revision、tracks，轨数 2，无逐行数据。`import tracks.mid --game 26.1.2 --parts 2 --out chosen.rsn` 得 1 轨，`inspect chosen.rsn --full` 回读轨名 two。
4. **P1 默认追加重复**　`import tracks.mid --into chosen.rsn --out duplicated.rsn` 成功且未警告，得到 3 轨。`triggers duplicated.rsn` 在 t=1 的 r=0 和 r=2 同时出现 source.track=2、source.midi=69。改用 `import tracks.mid --into chosen.rsn --parts 1 --out unique.rsn` 得 2 轨。`ui/score-import.ts` 对 partKey 已有声部默认取消勾选，`cli/materials.ts` 仅在同时提供音频或歌词且未显式选轨时拦截相同声部。纯谱追加不受该保护。建议先提供逐源行的名称、编号、预选状态、重复原因、音数、越界、重合与最大偏移，默认追加遇重复给出明确处理结果，保留显式选轨重复导入。回归应覆盖纯谱、带原曲、显式选择、全部重复与 NBS。当前 AI 可先导入隔离副本，对照目标工程的完整数据后指定 `--parts`，再核对触发。
5. **人控锁**　用 `inspect b.rsn --full` 的 project.revision 执行 `show propose b.rsn --revision 版本 --patch lock.json --out take.json`、`show apply b.rsn --proposal take.json --out c.rsn`。lock.json 内容如下。

   ```json
   {"version":1,"layers":[{"id":"L","at":[0,0,0],"color":"#123456","radius":0.12,"life":[0,80],"points":[[0,0,0]]}],"lock":["L"]}
   ```

   对 c.rsn 取新版本再用 `show propose` 加 `--dry-run`，分别提交 `{"version":1,"unlock":["L"]}` 和 `{"version":1,"remove":["L"]}`，均退出 1，分别报“未知字段”和“对象已锁定”。`ui/show-lanes.ts` 可人工解锁，`domain/show.ts` 的补丁只允许增加锁。AI 应提示需人工解锁，保留该保护。
6. **单层历史符合规格**　对 b.rsn 依次提交 `[{"op":"project","name":"B"}]` 和改名 C，每次 `edit b.rsn --ops 文件 --in-place --revision 当前版本`。每步更新版本，连续两次 `undo b.rsn --in-place --revision 当前版本` 依次得到 B、C。随后原位 undo、redo 也得到 B、C，版本前缀分别为 50240b51、d414ed3d。`cli/workflow.js:41–42,318` 有独立 redo 入口，与 undo 读取同一 .bak。原位写回交换两版，`--out` 只导出副本。[命令行说明](命令行.md)第 279 行明确只有一步。`ui/history.js` 保留至多 32 条。多步自动化应逐版另存。

## 旧版界面任务对照（69db84a）

按 `ui/actions.js` 的四组主菜单、开始页、右键、工具栏和专项编辑器归并同义入口。直接表示有命令或操作字段，组合表示需调用方计算或串接多步。下表为源码与帮助对照，具体独立实测见上文。

| 界面任务与入口 | CLI 与边界 |
| --- | --- |
| 开始页、新建、示例、打开、最近、移除记录、恢复 | `new --game`、`--template sample`、`inspect --full`、`projects list/add/forget/draft`、`drafts/recover`。打开指读取文件，恢复另存。 |
| 文件菜单的重命名、游戏版本、保存、另存、定位、返回 | `edit` 的 project.name、gameVersion，`--out` 或支持原位写的命令。定位文件夹和返回首页属桌面。 |
| 文件菜单的导入素材、原曲、歌词、已有声部、适配 | `import --into` 可搭配 `--parts` 或 `--track` 加 `--voice`。支持 `--fit`、`--audio`、`--lyrics`、`--shift`。歌词替换与清除原曲用 lyrics.set、reference.clear。导入预览有上述差异。 |
| 导入外部修改、试改所选、试听比较、部分采纳、放弃 | `propose`、`triggers/play/export --proposal --side`、`apply --only` 或分轨分段采纳，放弃时保留原件。音符提案含增改复制删除，不能承载任意工程操作。 |
| 文件菜单导出音频或乐谱 | `export --out` 支持 WAV、MIDI、NBS，可加范围、`--audible`。WAV 可选混音，乐谱交换会损失工程语义，保留 rsn。 |
| 编辑菜单撤销、重做、历史记录 | 两版切换见复现。无桌面历史列表和多步历史栈。 |
| 编辑菜单复制、拆分、删除、选择范围、拖移、裁剪 | `clip.add/copy/split/delete/move/trim`，`inspect` 查轨、片段和音符，按范围或 ID 定址。多选需组合，拖放避让需自行计算。 |
| 标记、首拍、速度拍号、循环、对齐原曲 | `mark.add/set/delete`、project 的 origin、bpm、meter、shift，view 的 range、loop 或 `adapt loop`。 |
| 视图菜单写音、编排、全曲、同刻触发、调音次数、节拍、折叠 | `triggers`、`build tune`。view 可存 writing、pro、beat、cursor、focus、guide、z、scroll。全曲适屏、折叠、跟随和即时焦点留在界面。 |
| 轨头、分组与右键，见 track-menu、groups | `track.add/set/copy/move/delete`，mute、solo、aux、group。整组改名静音需逐轨生成操作。整轨换声要兼顾轨默认 voice 与已有音符 note.set。 |
| 钢琴卷帘、长音、力度、奏法、逐音发声覆盖 | `note.add/set/copy/delete` 的 midi、k、a、tail、articulation、soundRoute 等，`schema` 看字段。笔刷、框选与按键手势为界面。 |
| 体检、移调变速、原曲处理、声部分离、循环试听 | `adapt health/import/fit/ref/loop`、`stems --stem`、`play --loops --mix` 或导出 WAV。分离是近似 DSP，音频自动转成完整乐谱仍需外部转谱或自行写音。 |
| 编辑菜单修改方块声音与资源包、实录槽、选层 | `voices`、`samples catalog/status/cache/gaps/fetch/prepare-meta-piano/list/add/map/rename/remove/original/preview/pack/import/install`。覆盖影响需组合检查使用轨和触发，下载、许可、原档与目标世界另有条件。 |
| 版本资源与默认来源 | `assets status/list/cache/use`，工程目标版本单独设置。未缓存时不能保证获得真实材质与音源。 |
| 人声、音效、舞台事件、特效轨、观众排练 | `cues list/add/set/remove/preview`、`stage list/edit/export`、`show inspect/propose/frame/review/video/apply`。移动、复制、裁剪、显隐与关键帧走补丁。视频输入 RGB24，仅预览。解锁见复现。 |
| 结构编辑器的创作模式、发声方式、试听、时序 | `build configure/sound/listen`，方案、逐轨逐音覆盖与 score/output 对比，`timing inspect/configure/handoff/render`。实时切换和空间漫游属桌面。 |
| 布线、支撑、范围、布局编辑器及布局库 | `build supports/configure`，`layout example/init/modules/check/import-structure/read/edit/preview/apply/clear`，`layout library list/show/save/save-as/replace/rename/delete/import/export/map`。布局 track 从 0 起，编辑轨号从 1 起。 |
| 结构检查、定位、材料、分层、调音、差异、预览 | `build check/diagnose/plan/materials/layers/tune/diff/preview`。返回问题与坐标，HTML 预览需材质。点击跳转、镜头和高亮属桌面。 |
| 结构导出下拉菜单，见 engineering.ts | 投影、Schem、放置函数、NBT 或分片 ZIP 用 `build export`，蓝图 JSON 用 `build plan`，材料及施工调音 CSV 用 `build materials/tune`，资源包、片头、交付包用 `build pack/intro/bundle`，演出另选 `--show`。 |
| 自由结构和离线世界 | `structure schema/inspect/edit/export/world-read/world-write`。写入新世界副本，先预览和核对指纹。游戏运行与实际施工另验。 |
| 作品与分享 | `community add/list/show/preview/download/open/favorite/collect/comment/publish/remove`。远端需连接与相应权限，发布和移除须确认。 |
| 设置、帮助菜单、首页引导、关于、命令行与 Skill | `--help`、`--version`、`doctor`、`skill status/install`。默认保存目录、自动草稿开关、外观、自动更新、快捷键面板、引导进度与 Skill 文本预览留在桌面。 |

**协作边界**　`ui/sync.js` 由桌面轮询外部文件，未保存时提示冲突。CLI 读取文件或已保存草稿，无法据此知道当前未保存选择、编辑内容或是否已在窗口接受变更。AI 应以明确版本为基准，优先另存或提案。音乐编辑为每秒 10 刻，show 为每秒 20 游戏刻，跨命令不可直接复用刻数。

## 原始审查的范围和限制

隔离副本 `probe.log` 显示 5 项通过。`test-output/cli-coverage/report.json` 记录 351 次调用，其中 296 次成功、55 次预期拒绝，按该测试聚合有 116 个成功命令键。它们包含别名和版本查询，不是产品操作总数。

- `tests/cli-coverage.test.ts` 查命令表、帮助及文档，还从 UI 和主进程导入的 domain/native 符号反查 CLI 依赖图，并核对 preload 通道登记。另有真实进程探针、错误及产物断言，超出了 CLI 自身帮助检查。
- 同一符号被引用不能证明两端传参、默认行为或结果一致。界面内部计算、同一 IPC 的不同动作、批处理顺序、条件组合也不能仅靠登记证明。导入默认值差异即为反例。帮助内出现过某选项也无法证明每个子命令组合都可执行。
- 本次 unprobed 有 assets list/cache、samples cache/fetch、community collect/publish、skill install 七项，指未验证成功路径。samples prepare-meta-piano 仅验证保护路径。samples install 的探针目标是临时合成世界。未验证真实远端、下载原档、实际安装或真实游戏行为。
