# 自由结构 CLI 示例

把本目录的 `mechanism.json` 复制到空目录后，可按以下命令从空白写入侦测器、活塞、比较器和带 NBT 的木桶，涉及四层高度。每一步都可从命令帮助和结构 schema 发现。也可直接用 `structure inspect portable.json --json` 查看[完整结构样本](portable.json)的负坐标、黏性活塞和嵌套 NBT。

```sh
rsnote --help
rsnote structure --help
rsnote structure schema --json
rsnote structure edit --ops mechanism.json --origin=0,0,0 --data-version 5136 --dry-run --json
rsnote structure edit --ops mechanism.json --origin=0,0,0 --data-version 5136 --out fixture-mechanism.json --json
rsnote structure inspect fixture-mechanism.json --at=2,3,1 --json
rsnote structure export fixture-mechanism.json --out fixture-mechanism.nbt --json
rsnote structure inspect fixture-mechanism.nbt --at=2,3,1 --json
```

两次木桶查询会返回 `minecraft:barrel`、`facing: "up"`、复合标签内的 `Items` 列表，以及值为 `"9223372036854775807"` 的 `long` 标签。初次预览含 10 个新增坐标，其中两格显式为空气。若给写出命令加 `--revision`，填写初次预览的 `revision`。

## 在合成世界上复现

从源码 `app/` 目录运行一次夹具生成命令。参数须是尚不存在的目录。夹具采用带现代 `dimensions` 目录布局的合成 Java Anvil 数据，包含负坐标区块和带嵌套 NBT 的箱子。

```sh
node --input-type=module -e "import { makeAnvilFixture } from './tests/anvil-world-fixture.ts'; makeAnvilFixture(process.argv[1], {modern:true});" ./fixture-world
rsnote structure edit --ops ../docs/examples/free-structure/mechanism.json --origin=0,0,0 --data-version 5136 --out fixture-mechanism.json
rsnote structure world-read fixture-world --from=-17,0,-16 --to=-14,3,-14 --include-air --out fixture-before.json --json
rsnote structure world-write fixture-world fixture-mechanism.json --at=-17,0,-16 --dry-run --json
```

预览会在 `(-16,0,-16)` 报告箱子冲突。确认自己操作的是刚生成的合成世界后，带 `--overwrite` 重跑预览。将实际返回的 `fingerprint` 代入以下 `PREVIEW_FINGERPRINT`。

```sh
rsnote structure world-write fixture-world fixture-mechanism.json --at=-17,0,-16 --overwrite --dry-run --json
rsnote structure world-write fixture-world fixture-mechanism.json --at=-17,0,-16 --overwrite --revision PREVIEW_FINGERPRINT --out fixture-world-copy --json
rsnote structure world-read fixture-world-copy --from=-17,0,-16 --to=-14,3,-14 --out fixture-after.json --json
rsnote structure inspect fixture-after.json --at=2,3,1 --json
rsnote structure world-read fixture-world --from=-16,0,-16 --to=-16,0,-16 --json
```

副本回读坐标以选区最小角为零点，`2,3,1` 对应世界 `-15,3,-15` 的木桶。原世界仍在 `-16,0,-16` 保存箱子。用原目录或旧副本即可回退。`verified: true` 表示复核了写入后方块的状态与 NBT；红石信号、游戏加载和发声分别由 `signalInference`、`gameTest` 报告。

## 追加乐曲或时序

已有乐曲时可生成蓝图，取回音符标注，再依实际坐标编辑。自由结构文件可以直接写入世界副本，也可以另存到布局库。

```sh
rsnote build plan song.rsn --out score-plan.json --json
rsnote structure inspect score-plan.json --json
rsnote timing handoff recorded-song.rsn --out recorded-timing.json --json
```

把下面的数组保存为 `append.json`。`NOTE_ID_FROM_HANDOFF` 换成实录 `recorded-timing.json` 的一个音符 ID。`paste` 可直接用 `.rsn` 文件；使用保存的蓝图可保留已选构建范围和布线。`timing` 将手选起奏刻标在机关位置，音符的游戏刻和独立收音计划仍可从原手递文件读取。

```json
[
  {"op":"paste","file":"score-plan.json","at":{"x":20,"y":0,"z":0}},
  {"op":"timing","file":"recorded-timing.json","positions":[{"noteId":"NOTE_ID_FROM_HANDOFF","at":{"x":2,"y":3,"z":1},"name":"机关对应音符"}]}
]
```

```sh
rsnote structure edit fixture-mechanism.json --ops append.json --dry-run --json
rsnote structure edit fixture-mechanism.json --ops append.json --out fixture-scored.json --json
rsnote layout library save "机关与曲目" fixture-scored.json --json
rsnote layout library export "机关与曲目" fixture-library.json --json
```

Java 结构与世界的边界见[命令行文档](../../命令行.md#自由结构与离线世界副本)。

## 自动验证

从源码 `app/` 运行 `node --test tests/cli-coverage.test.ts`，实际执行全部结构子命令，核对布局库跨工程取用、旧布局的限制、实录音符坐标及合成世界写入。`node --test tests/cli.test.js` 会打包或执行 `RSNOTE_TEST_CLI` 指定的独立 CLI，并在临时配置和合成世界上复用同一结构探针。上述探针均以合成或自造的数据运行。
