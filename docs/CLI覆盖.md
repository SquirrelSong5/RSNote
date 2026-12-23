# RSNote 操作与 CLI 对照

从 `rsnote --help` 查入口，用 `rsnote schema` 查可批量编辑的字段，用 `rsnote build --help` 等子命令帮助查具体参数。下表省略命令开头的 `rsnote`。拖动、选中、缩放、镜头和窗口布局等交互只列出对应的数据操作。

## 桌面与批量编辑验证

- [写入后的体检](命令行.md#写入后的体检)随工程写入、预演、撤销和重做返回。`silent` 按轨给出能否发声的结论，合并静音、独奏、缺实录、音域外和未分配，再附谱面和其余输出诊断。验证失败与普通只读命令沿用原格式。见 `tests/cli-coverage.test.ts`、`tests/desktop-session.ts` 和 `tests/write-diagnostics.test.ts`。

- `desktop status/snapshot/view/edit/undo/redo/settings/shortcuts/guide` 使用同一用户配置。tests/desktop-session.ts 在隐藏 Electron 中运行 CLI，核对选区、未保存副本、版本冲突、撤销重做、设置与引导。普通文件模式不需要桌面。
- `new --out` 成功写入后，同一配置下运行中的桌面先保存当前草稿，再打开新工程。tests/desktop-session.ts 覆盖从首页打开、从关闭了自动草稿与视图跟随的工程切换、引导结束后切换，以及恢复切换前的草稿。
- `desktop` 请求通过目录变更唤醒窗口，tests/desktop-session.ts 验证通知和实际应答。写回工程时立即检查已登记的版本，tests/sync.js 验证安装版的自动打开、同步、冲突保护、撤销与重启。单次编辑仍整批应用。
- `skill read` 可读内置说明。导入预检与重复保护、组操作、selection 多选、track.voice 换声、samples usage 影响范围、演出锁定和刻度换算均有独立测试。文件历史与窗口历史分别管理。
- 底栏的 CLI 文字左侧有状态灯。悬停或键盘聚焦可查看状态说明，减弱动效时执行中的状态灯保持常亮。

## 工程记录与版本

`projects forget 记录ID --confirm` 移除一条记录。文件保留在原处，自动备份保留在本机；从没保存的工程进入最近删除，保留 30 天。`projects removed` 可查最近删除，`projects restore 草稿ID` 可恢复。对应全部工程列表中的移除、删除与恢复按钮。

`projects history 文件.rsn [--entry 编号 --out 新.rsn]` 对应「文件 → 历史版本」的列表与「另存为…」。界面的「恢复」等于取出后用 `edit` 或 `desktop edit` 写回，「丢弃，回到文件里的样子」丢掉的内容同样进这份列表。tests/project-history.test.ts 覆盖列表合并、打开带回修改、文件被改过的提示、丢弃、去重、50 份上限和 30 天清除，tests/save.ts 离屏验证提示条、历史版本另存与恢复。

## 在谱面查看 CLI 操作

写音和编排底栏的 CLI 状态对应当前工程。点击 CLI 或聚焦后按 Enter 或空格，可设置两个开关。默认显示标记，跟随视图默认关闭。普通文件命令按已打开文件匹配。直接用 desktop 操作窗口时，也能标出尚未保存的编辑。

- 「显示操作标记」控制轨头、操作范围、音符与试改落点。只有命令能定位到单个音符时才画指针。指针不控制实际鼠标。命令读取了整份文件时，无法由此推断助手正在思考哪一小节。
- 开启跟随后，CLI 从当前底稿或其后续版本另存的工程可以自动打开，标题显示文件名。同名文件和手工复制不会建立关联。以同一 RSNOTE_SESSION 串联一个任务的多次命令。见 tests/cli-versions.ts。
- 「跟随视图」让画面移动到命令操作的位置。手动浏览会关掉跟随，可再次打开。播放、试改或拖动时暂不跟随。有未保存修改时只显示当前窗口的直接操作标记，避免把磁盘版本的落点画到草稿上。跟随不会切换写入轨或改变选区，也不会采纳提案。
- 「帮助 → 让 AI 帮忙编曲或扒谱」提供「基础编曲」和「扒谱与改编」的独立安装入口及可复制的 AI 提示词。客户端自带 CLI。窗口中的安装操作对应 `skill install`，安装前可以查看目标位置，对应 `skill status`。未改动的旧版标「可更新」，对应 `skill install` 或一次全部更新的 `skill update`。本地改过的保留，`doctor` 追加一句 `skillNotice`。tests/skill-version.test.ts 与 cli-coverage 在临时主目录验证，tests/assistant-ui.ts 离屏截图验证窗口。
- 「帮助 → 反馈问题」和「关于 RSNote」里的同名按钮对应 `feedback`。两边用 `domain/feedback.ts` 生成同一份文字和预填 Issue 链接，只含软件版本、系统、芯片和勾选后附上的最近出错记录（最多 20 条，已去掉路径）。界面的「在 GitHub 提交」打开同一链接，「复制反馈内容」复制同一段文字。命令行失败和窗口报错都记进同一份本机记录，`feedback --log` 附上。tests/feedback.test.ts 验证去路径和链接参数，cli-coverage 实跑命令，tests/help.ts 离屏截图验证窗口。
- 多个任务可并行。为需要跨命令跟随的每项工作分别设置临时环境变量 `RSNOTE_SESSION`，同一任务沿用同一随机值。多个任务同时活动时优先跟随当前任务。未设置时只能区分各进程，无法识别前后命令是否来自同一任务。
- 文件命令结束后标记保留约 6 秒，桌面直接操作约 4 秒。界面一次最多绘制 4 个活动任务，每个任务的改前和改后各保留最多 64 个音符位置。完整结果以命令输出与工程为准。
- 复验时在 app 下先运行 `npm run compile`，再运行 `node --test tests/cli-activity.test.ts` 和 `node tests/cli-activity-ui.ts`。后者用独立临时配置打开离屏静音窗口，实跑 CLI，检查底栏状态和键盘焦点、两个开关、安装入口、跟随、路径隔离与原件完整性，并保存浅色和深色截图。

[独立产品覆盖审查](CLI产品覆盖审查.md) 列出了命令验收与产品操作覆盖的差异。

## 工程和声音

| 操作 | CLI |
| --- | --- |
| 新建、打开、另存、恢复 | `new --game 26.1.2`，小样加 `--template sample`。用 `inspect` 读取，写工程用 `--out 新.rsn`。原位修改用 `--in-place --revision`，可用 `history` 查看 32 步历史，`undo`、`redo` 多步切换，`restore` 按版本恢复 |
| 最近工程 | `projects list [--search 关键词]` 按名称或路径筛选，`projects add 文件.rsn` 登记已有文件，`projects forget 文件ID --confirm` 仅移除记录 |
| 历史版本 | `projects history 文件.rsn` 列出，`--entry 编号 --out 新.rsn` 另存为新文件 |
| 放进游戏 | 右上角「放进游戏」先显示首屏：游戏版本、「有 N 个音需要资源包」一句、「只用游戏原声」和「导出到游戏」，对应 `build diagnose` 的资源包判断与 `build bundle --out 交付.zip`。布线、宽度、布局库、三维预览、演出、材料与调音收在「进阶」里，对应原有的 `build configure/tune/materials`、`layout` 与 `show` 命令，界面不新增工程能力。顶部「只用游戏原声」对应本次生效的 `build bundle --sound-scheme vanilla`，「保存到工程」对应 `build configure --sound-scheme vanilla --out 新.rsn`。桌面新建和小样默认游戏声音「允许资源包」，即 `buildSoundScheme: auto` |
| 原版可用 / 需要资源包 / 3 个音不响 | 顶栏按钮、混合工程的轨头小图标、「放进游戏」首行。悬停或聚焦显示原因。有音不响时点一下定位，体检也排在最前。对应 `inspect` 和 `build` 输出的 `pack`，用了 TimGM6mb 时另有 `licenseNotices`，见 tests/pack-need.test.ts 和 tests/custom-recording.test.ts |
| 导入确认卡 | 首页「还原一首曲子」把文件、工程名、游戏声音、游戏版本和可选的音轨调整放在一张卡上，对应 `import 曲子.mid --audio 原曲.mp3 --game 版本 --out 新.rsn`。版本每次都要自己选。只导入录音时卡片之后出现「让 AI 扒谱」：可复制的提示词、助手选择和「安装」，对应 `skill status/install --name rsnote-transcribe`，AI 用 `desktop status` 找到当前工程 |
| 新手引导 | `desktop guide` 查看任务与进度，指定课程打开引导。引导复用 `edit`、`import`、`adapt health`、`inspect`、`propose`、`play` 及 `build diagnose/tune/listen/bundle` 所覆盖的现有能力 |
| 完整音高和线路音域 | `import --fit preserve` 默认保留音高，`note.add` 支持 `midi`。用 `build diagnose` 或 `build configure` 搭配 `--range` 检查或保存 `vanilla`、`extended`、`heads` 方案，`build tune` 查底座和调音，`build listen --out 试听.wav` 试听，`build pack` 或 `build bundle` 导出配套资源 |
| 本机布局库 | `layout library list/show/save/save-as/replace/rename/delete/import/export/map`，跨歌先核对轨序和余轨，`layout preview/apply/clear` 预览、写入独立快照、恢复内置。桌面只有一个编辑器，改名、删除、导入导出和换轨在 CLI |
| 未保存的工程（本机自动备份） | `projects draft 文件.rsn` 复制成一份未保存的新工程，`drafts` 查看自动备份，`recover 草稿ID --out 恢复.rsn` 导出副本 |
| 工程参数、标记和循环 | `edit --ops` 的 `project`、`mark.*`、`view`，也可用 `adapt loop` 设置循环 |
| 轨道、分组、片段、音符和长音 | `edit` 的 `track.*`、`clip.*`、`note.*`。用 `track.set` 的 `group` 分组，传 null 解除，对应界面里拖轨头换组和轨道菜单的「移到」「移出分组」。轨道默认音色用 `track.set`，已有音符换声用 `note.set`。用 `triggers` 查补触发 |
| 力度栏 | `edit` 的 `note.set` 写 `a`（0 到 1），加 `dynamics:true` 等同在「允许资源包」下拖动力度，让整条轨分力度，`false` 关闭。轻重怎样变成游戏里的响度由 `build pack`、`build bundle`、`export` 和 `play` 用同一份规则处理，见[音色](音色.md)。力度栏的高度和收起对应 `desktop settings` 的 `velocityHeight`、`velocityShown` |
| 长音怎么响 | `edit` 的 `note.set` 写 `tail`，`kind` 为 `hold`、`fade` 或 `repeat`，传 null 恢复自然。界面里轮奏固定每 2 刻一次，或沿用上次的间隔，别的间隔用命令行写 `step` |
| 试改与试听 | `propose` 生成单轨或多轨时间段建议，`--tracks`、`--transpose`、`--ops` 见[试改](试改.md)。`play`、`triggers`、`export` 可加 `--proposal`，`--side before\|after` 对比原稿和建议。确认后用 `apply`，`--only`、`--tracks`、`--accept-start/--accept-end` 部分采纳 |
| MIDI、NBS、原曲和歌词 | `import` 新建或 `--into` 导入。原曲可加 `--lyrics 歌词.lrc` 同步导入歌词。用 `edit` 的 `reference.clear`、`lyrics.set` 清理或替换，`export` 输出 WAV、MIDI、NBS |
| 体检、适配、原曲处理 | `adapt health/import/fit/ref`。体检探针验证短时大跳的定位、真实前后音及音程。速度和移调见 `adapt --help` |
| 声部分离与外部转谱 | `stems --stem … --out 声部.wav`，用 `import` 导入外部 MIDI/NBS 或 `edit --ops` 直接写音 |
| 音色槽与存档资源包 | `voices`，`samples catalog/list/credits/add/rename/remove/original/preview/pack/import/install`。`samples credits` 输出与导出附带的 CREDITS.txt 同一份，探针核对自备音频照抄许可、`--out` 只收 .txt、`export --out x.wav` 旁边写 `.CREDITS.txt`。本地 add、original、remove 支持 `--root`，preview 支持 `--midi` 并报告根音、变调半音数与来源类型。仅 install 写入目标世界 |
| [公共音色](公共音色.md) | `samples catalog --json` 列出逐键录音、层条件、固定版本、许可、来源和 SHA-256，默认推荐的 Meta Piano 带 `recommended: true`，每项带结构化 `credit`（tonejs 标出处不明，Iowa 为「声明」、商用待确认），离线探针核对它的 352 份录音、CC0 许可和 Iowa 的官网来源与授权说明。`samples cache --public` 和 `samples add --public` 支持按 `--roots`、`--public-articulation`、`--public-velocity` 选择。用 `samples status --json` 检查已缓存层，Iowa 原档支持 `samples pack/import` 离线无损转移 |
| [民族乐器实录](民族乐器实录.md) | `samples gaps [音色ID]` 查看实录覆盖和缺口，`samples fetch 音色ID --from 源档目录 --out 音色.zip` 核验取次并生成可导入的 ZIP |
| [Meta Piano](P0实录音源.md) | `samples prepare-meta-piano --root MIDI [--from 原版WAV.zip] --out 音色.zip --json` 按键准备四档原 WAV，单条超过 4 MiB 时拒绝生成。用 `samples import` 离线导入，用 `samples preview --velocity` 核对各档。离线同步验收实际运行参数、错误原档和输出保护探针 |
| 本地实录层 | `samples map --file 映射.json` 批量导入自有录音与层元数据，`samples list` 列出各层与源时长，`samples preview` 可输入实际音高、力度、奏法和时值，力度默认 0.5，与界面试听和新音符一致，`samples original/remove --sample-key` 精确操作某层，`samples pack/import` 转移原录音。通过 `edit` 持久化音符的 `articulation` 和 `tail.kind=recording`，`export --out 试听.wav` 复用选样 |
| 人声、音效、舞台 | `cues list/add/set/remove/preview`，`stage list/edit/export`。实体线路配合附加演出用 `build bundle`。桌面点录音片段调音量、类型和删除，起点靠拖动，舞台单独导出是「放进游戏」里的「演出数据包」 |
| 特效轨与演出 | [show inspect / propose / frame / review / apply](观众预览.md)。`ops` 移动、复制、裁剪、关键帧和显隐。提案可锁对象，解锁由人在编辑器中操作。`stage export --show` 选择粒子、展示实体、灯光、歌词。`build bundle --show` 将图层与歌词按同一实体蓝图和启动延迟写入 `performance.zip`，回读确认包中无音符盒播放命令。外部函数另需 `--allow-functions`。轨道展开与整体隐藏仅属界面状态。新增图层、关键帧和属性编辑只在 CLI，桌面可移动、裁剪、复制、锁定、显隐和删除图层 |
| 舞台视频 | [`show video`](舞台视频.md) 接受本地 RGB24、屏位、尺寸、旋转、裁切和绝对刻。`show frame / review` 返回每刻视频帧、遮挡与出框量。`show apply` 另存后可在结构编辑器播放、拖动时间及切换观众视角。游戏导出报告屏幕视频仅供预览 |
| 作品库、改编与分享 | `community add/list/show/preview/download/open/favorite/collect/comment/publish/remove`。远程操作需显式指定连接，发布和移除需确认。桌面只保留存入、打开、导出分享文件和删除 |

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

## 建造和材料

| 操作 | CLI |
| --- | --- |
| 查看工程布线设置 | `inspect` 顶层的 `buildRouting`、`buildSupport`、`buildLayout`、`buildWidth` 含缺省值。`inspect --full` 的 `project` 保留原有字段，不补写缺省值 |
| 跨工程自定义原版布局 | `layout example/read/edit/preview/apply/clear`。快照为 `project.buildRule`，优先于内置布局和分线。可用 `build diagnose/plan/export` 校验和导出，见[规则示例](命令行.md#自定义原版布局) |
| 三维模块布局 | `layout init`、`layout example --spatial`、`layout modules`、`layout check`、`layout import-structure --name --out`。探针从跨层规则和原版 NBT 模块检查端口、占位、抵达刻、轨道绑定与复用，经 `layout preview/apply`、`layout library` 与 `build diagnose/plan/preview/export` 回读快照、预览输入和实体坐标，并验证冲突与篡改时不生成文件。见[三维模块布局](命令行.md#三维模块布局) |
| 自由方块与离线世界副本 | `structure schema/inspect/edit/export/world-read/world-write`。CLI 探针覆盖从空白开始、相对坐标、移动清除、带类型 NBT、跨负坐标区块、世界覆盖预览与指纹、授权、写入回读及原世界逐区文件不变。独立 CLI 复用同一探针；源码 CLI 另跑蓝图、实录时序和布局库复用。见[自由结构](命令行.md#自由结构与离线世界副本) |
| 保存工程布线选项 | `build configure 工程.rsn --routing group --support bricks --layout snake --width 48 --out 新.rsn`，至少一项，可指定 `--revision` |
| 工程播放方案和覆盖 | `build sound` 返回保存的方案与覆盖、实际分配及诊断。用 `build configure --sound-scheme` 保存方案，`--track` 和 `--notes` 指定目标，`--sound-route` 设置或清除覆盖。工程建造命令可临时覆盖，原谱和输出用 `build listen --source score\|output --out`。时序命令接受临时方案。 |
| 一步换成录音乐器 | 「换音色」的「录音乐器」「用自己的录音…」对应 `samples add 工程.rsn --track 轨号 (--public 音色ID \| --file 单音.wav) --out 新.rsn`，自动挑不影响其他轨的乐器位并整轨移过去；「这首歌用到的录音…」对应 `samples list/preview/remove`。批量和分层导入、改名、音色包和安装到存档只在 CLI。 |
| 游戏声音与原地试听 | 新建工程和工具栏的「游戏声音」（只用游戏原声 / 允许资源包，进阶三项）对应 `build configure --sound-scheme vanilla\|auto\|no-heads\|heads\|custom`，「试听乐谱 / 试听游戏里」对应 `build listen --source score\|output`。「视图 → 显示建造细节」（默认打开）只切换轨头的借用方块列表，开关对应 `desktop settings` 的 `buildDetails`，建造细节用 `build sound` 读取。拖动轨头右边缘调整宽度对应 `desktop settings` 的 `railWidth`。 轨头、音符与多选菜单的焦点和定位、滚动到诊断位置、即时扬声器切换是桌面操作。当前窗口的历史可用 `desktop undo/redo`。CLI 用音符 ID 与轨号定址，诊断返回位置，试听可写 WAV，配置副本可回退到原文件，原位批量 edit 可用 undo。 |
| 校验、诊断、清单和差异 | `build check/diagnose/plan/diff`，`validate` 同 check，`generate` 同 plan。`build supports` 列出可用支撑方块。检查 `valid`、`issues`、实际 `layout` 和 `lanes` |
| 材料、分层、调音 | `build materials/layers/tune`，可导出 CSV，后两者支持 `--layer Y` |
| 三维预览、空间试听 | `build preview --out 预览.html`，`build listen --at X,Y,Z --radius 48 --out 试听.wav`，`play`、`spatial` 同 listen。给出 `--out` 时试听只写文件 |
| 结构、投影、施工与交付 | `build export` 输出 NBT、多片 ZIP、Litematic、Schem、mcfunction 等，`build bundle` 从工程打包结构、投影和配套资源 |
| 分区采样与头颅 | `build pack`、`build bundle` 支持 `--range extended\|heads` 和 `--hide-heads`。回读结构中继器、头颅事件、分区 OGG 和 `circuit.json` 逐键移调。默认显示头颅，隐藏时验证主包透明像素及交付包内 `visible-heads.zip` 的恢复贴图。另验无头颅、旧版和其他命令拒绝隐藏 |
| 严格实录线路 | `build configure`、`diagnose`、`plan`、`listen`、`pack`、`bundle` 和 `intro` 接受 `--sound-mode legacy\|recordings\|hybrid`。覆盖同音不同奏法的和弦、原录音复用、槽位不足与版本限制、清单回读、原版事件透传及空间试听自然音尾 |
| 片头音色展示区 | `build intro 工程.rsn --out 片头.zip` 独立生成按钮结构和音色表，沿用正片音域与底座，支持 `--json` 回读台号与事件 |
| 音尾与按刻收音 | `timing inspect` 逐音报告实录音尾、空隙和同音重叠，`timing configure --release natural\|exact` 保存收音方式，`timing handoff --out 时序.json` 交给外部工具，`timing render --out 对照.wav` 生成原速录音对照，只写文件。build 自动读取 buildRelease，见[时序](时序.md) |

默认按可听范围内全部有效触发建造，保留同刻多轨和延音补触发。超出建造限制时报告错误，由创作者决定如何调整。四项设置分别按显式参数、工程字段、缺省值取值。缺省为按轨布线、石头支撑、折返。未指定宽度时，折返自动推荐宽度，最低 48 格，直线默认 48 格。可用 `--width 48` 固定宽度。生成范围和延音模式只用于本次生成。已导出的清单固定布线，不接受重新配置。分线里的轨号和音色索引从 0 开始，编辑命令的轨号从 1 开始。

完整示例见[命令行](命令行.md)、[工程命令](工程命令.md)和[随安装包提供的 Skill](../app/skills/rsnote/SKILL.md)。

## 同步验收

`app/tests/cli-coverage.test.ts` 随 `npm test` 运行，登记表在 `app/tests/cli-coverage.ts`。它不按关键词判断，而是：

- 用 TypeScript 语法树读取 `cli/workflow.js` 与各子命令模块的命令表，`cli/main.js` 新增模块未登记命令表即失败。每个子命令和选项都要出现在对应 `--help`，子命令还要写进本文或[命令行](命令行.md)。
- 用 esbuild 依赖图对比界面与桌面主进程引用的 `domain/`、`native/` 导出。界面新用到而 CLI 未引用的导出，必须接入 CLI 或在 `uiOnly` 写明理由，已接入的旧理由也须删除。`preload.cjs` 的每个 IPC 通道同样须对应 CLI 或注明仅桌面。
- 在临时 HOME、配置目录和 `RSNOTE_PROFILE` 中无头、静音地运行子命令，并回读写入结果和错误定位。`RSNOTE_AUDIO_SINK` 让 `play` 写文件。离线回归无法成功执行的入口列在 `unprobed`，附替代验证。有正式原档时，将 `RSNOTE_CLI_META_ARCHIVE` 设为 Meta Piano 原版 WAV ZIP 的绝对路径，补跑四档原音查询、取包、离线导入、试听和超限拒绝。默认也会执行参数、原档和输出保护探针。运行记录写入 `app/test-output/cli-coverage/report.json`。
- 实录缺样汇总见 tests/cli-coverage.test.ts 的采样映射与区间核对。tests/desktop-session.ts 覆盖从其他工程导入原曲新建、首次写入一起听、手动选原曲及桌面缺样回执。
