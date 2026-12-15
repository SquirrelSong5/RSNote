# Java Anvil 世界副本

RSNote 可以离线读取 Java 世界中的方块选区，并把自由结构直接写入新副本的 Anvil 区域文件。适配器读取明确指定的世界根目录和维度。它不搜索游戏安装、存档或已启动的客户端。

## 接口

[app/native/anvil-world.ts](../app/native/anvil-world.ts) 提供三个同步入口。输入结构采用 [FreeStructure](../app/domain/free-structure.ts)，保留方块状态与带类型的方块实体 NBT。

| 入口 | 参数与结果 |
| --- | --- |
| `readWorldSelection({ world, dimension, min, max, includeAir })` | 两端均包含，两个角可反向输入。返回以选区最小角为 `(0,0,0)` 的自由结构。默认省略空气，`includeAir: true` 保留显式空气。 |
| `previewWorldWrite({ world, dimension, volume, anchor, map, overwrite, allowActive, createEmptyChunks })` | 只读预览。返回 `changes`、`conflicts`、`createdChunks`、`blocked`、`warnings` 和 `fingerprint`。变更及冲突的 `before`、`after` 均用世界绝对坐标。 |
| `applyWorldWrite({ ...预览参数, out, expectedFingerprint })` | `out` 是源目录之外尚不存在的新目录，且父目录须已存在。指定 `expectedFingerprint` 时复核预览内容。成功后返回预览报告、绝对输出路径 `output` 和 `verified: true`。 |

维度默认为 `minecraft:overworld`，主世界、下界、末地和已生成的自定义维度均以资源 ID 指定。自动识别 Java 26.1 以前的根目录、`DIM-1`、`DIM1`，以及 26.1 起的 `dimensions/<namespace>/<path>`。同一维度出现两套区域目录时停止处理。[Minecraft Java 26.1 的世界目录变更](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-1)

世界坐标等于结构格坐标加 `anchor`。缺省的格子不参与写入。显式空气可以清除已有方块，并计入冲突。相同状态与相同方块实体数据不产生变更。已有非空气方块或方块实体的变更须明确授权 `overwrite`。映射键和目标均使用命名空间 ID。字符串目标保留原属性，使用对象 `{ id, props }` 可替换属性。带有方块实体时，改变方块 ID 的映射会被拒绝。方块实体必须携带命名空间 `id`，适配器依据目标位置写入最外层 `x/y/z`，保留嵌套的坐标样字段与未知类型。写入器验证 NBT 与 Anvil 格式，游戏注册表仍决定给定版本是否支持具体方块 ID、状态及其方块实体配对。

命令方块、命令或 URL 点击事件、结构方块、拼图方块和刷怪内容等沿用自由结构的主动内容检测，应用时需明确指定 `allowActive: true`。报告把主动内容或数据版本阻断与占位冲突分开。未知方块仍可携带到目标文件。写入器不执行或模拟 NBT、红石、流体和邻居更新。选区读取也不会从方块状态推断音符的运行时触发刻。

## 区域、缓存与保真

- 支持现代根区块格式，世界与目标区块 DataVersion 限于 2860–5136（Java 1.18 至项目目标 26.4）。结构携带 DataVersion 时，发生变更的区块必须至少达到该版本。结构省略版本时按目标区块处理。区块须为完整的 `full` 状态，地址范围须具有已生成的生物群系段。选区最多扫描 262,144 格，单次操作最多寻址 256 个区块，单个区域文件最多 256 MiB，寻址区域合计最多 512 MiB。支持 gzip、zlib 与未压缩的区块。触及旧版区块、外置 `.mcc`、LZ4 等其他编码或重编码后超过 255 个扇区的区块会报错。未寻址的区块在重写区域时直接复制原始扇区和时间戳。[Java 区域文件格式](https://minecraft.wiki/w/Region_file_format) · [Java 区块格式](https://minecraft.wiki/w/Chunk_format)
- 缺失区块默认报错。显式使用 `createEmptyChunks: true` 时，可在已存在区域目录的内置维度创建缺失区块和新 `.mca` 文件。新增的是空地形及固定原版生物群系，游戏按已生成区块读取，后续普通地形生成会跳过这些位置。只适用于原版高度配置。使用自定义高度或数据包覆盖内置维度的世界应关闭此选项。缺失整维度、部分生成区块及缺失生物群系的已有区块不会合成。
- 方块修改后清除所改区块的标准高度图与光照缓存，设置 `isLightOn=0`，供游戏重新计算。未知高度图字段保留。只删除修改位置已有的方块刻和流体刻，保留其他刻、区块生成的 `PostProcessing` 记录和实体文件。现有 POI 记录保留并将对应修改段设为需刷新。相邻区块的光照缓存保留，边界重照明和重算结果尚未在游戏中验证。[区块派生数据](https://minecraftdocs.dev/systems/world/chunk-anatomy) · [兴趣点文件格式](https://minecraft.wiki/w/Point_of_Interest_format)
- 保留未涉及的普通文件、普通实体和 NBT 未知字段。修改的区块重新编码，区域文件可重新分配扇区，未使用的扇区不被复制。文件内容保真不表示复制文件时间戳或原文件的压缩字节布局。

## 文件操作与验证

任何 `session.lock` 标记都会阻止读取或应用。Node 无法跨平台无副作用地探测 Java 的文件锁，故入口要求已离线且无锁标记的世界副本。输入和输出路径拒绝符号链接、目录联接、非常规文件，文件树复制也拒绝硬链接。复制期间比较源树元数据，写入前复核暂存副本的预览指纹。暂存副本完成全部写入后，从磁盘重新打开并逐格核对状态及方块实体，然后发布结果。失败会清理暂存目录。Windows 发布时目标必须不存在，POSIX 会先独占预留空目录再以重命名发布。应使用稳定且仅由调用者控制的目录。适配器不承诺对其他进程蓄意同时改动路径或突然掉电提供事务保障。

在 `app` 下执行 `node --test tests/anvil-world.test.ts`。专项验证覆盖跨负坐标区块和区域、超过 16 状态的调色板、显式新建区域、维度路径、主动内容和冲突阻断、符号链接和锁、失败原子性、源目录 SHA-256，以及含嵌套 NBT 的方块实体。合成夹具不依赖游戏目录。若本地有项目历史验证生成的 `test-output/minecraft-java/run1/world-rsnote-heads`，另测试 Java 26.1.2 头颅的离线复制和回读。缺少该验证产物时只跳过这项。测试不启动游戏或服务端。
