# 音高、时序与落谱

## 选择适合音符盒的拍速

按标称 10 红石刻每秒、以四分音符计 BPM。每拍刻数为 600/BPM，每拍分成 m 份时，单份刻数为 600/(BPM × m)。先看乐句中实际使用最频繁的细分。

| 四分音符 BPM | 每拍刻数 | 每八分音符刻数 | 适用判断 |
| --- | ---: | ---: | --- |
| 75 | 8 | 4 | 十六分音符两刻 |
| 97 | 6.186 | 3.093 | 保留原速时按绝对时间取整 |
| 100 | 6 | 3 | 八分音符均匀，十六分音符仍需交替分配 |
| 150 | 4 | 2 | 十六分音符一刻 |

保留原速时，以强拍锚点 A 秒和距锚点的四分音符拍数 b 计算 `round(10 × (A + b × 60/BPM))`。同时起音的声部共用同一结果。别先把单个间隔四舍五入再累加。遇到自由速度引子、渐慢尾奏或速度变化，按段重新定位锚点。两个不同起音撞到同刻时，回听后选择保留重音、调整邻音或简化装饰，别把后面所有音推迟。

可改速度时，用相邻的整数细分刻数 k 反推候选 `600/(m × k)`，比较速度偏差和强弱拍。先试听，特别留意三连音和切分。直接修改 BPM 只改变网格。RSNote 1.5 可用 `rsnote adapt fit "工程.rsn" --speed auto --dry-run --json` 预检整曲重排。需要保持指定速度时将 auto 替换为目标与原速度之比。若要同步处理已有参考音频，加 `--sync-ref`。确认起音、片段边界、音域、舞台事件、标记与歌词后，带 `--revision REV` 并将 `--dry-run` 换成 `--out "适配.rsn"`。独立人声和音效仅移动起点，录音时长不变，长句需要重新对齐。

若原速度 B、目标速度 C，原强拍在 A 秒、新强拍在 D 秒，则匀速段的新时间为 `D + (原时间 − A) × B / C`。另制对照音频副本，时长乘 B/C，变速因子为 C/B。若移调 s 个半音，音频频率乘 `2^(s/12)`。FFmpeg 有 rubberband 滤镜时可用 tempo 和 pitch 独立控制，先检查本地支持。调整参考偏移时避免同时平移音频和工程两遍。LRC 以秒记时，RSNote 工程歌词时间用刻，可有小数。核对首句、中段、尾句。

## 先算整句再落单音

原版常用旋律乐器的调音值 k 从 0 到 24，中央 C 按 MIDI 60 计。以下是常用标称音区，特殊音色以目标游戏版本和实际采样为准。打击乐调音值主要改变音色，不随全曲移调。

| 音色 ID | k=0 | k=24 |
| --- | ---: | ---: |
| bass | 30 | 54 |
| guitar | 42 | 66 |
| harp / pling | 54 | 78 |
| flute | 66 | 90 |
| bell / chime | 78 | 102 |

设主奏低界为 L，原乐句最低、最高音为 p、q。可保持旋律完整的总移调量范围是 `[L − p, L + 24 − q]`。先对全曲有调声部选同一调性偏移量，再给各乐器整句选八度。例：49–66 移到 pling，允许整体上移 5–12 半音。降五半音再升一八度，相当于净升七半音，得到 56–73。逐音写入 `k = MIDI + 总移调量 − L`。若跨度超过 24，先按乐句重新配器，再考虑有意的八度跳转。

## CLI 最小闭环

先确认目标游戏版本。以下仅以 26.1.2 为例。文件名用空闲路径，以下命令在制作目录运行。

```sh
rsnote new --game 26.1.2 --name "短句" --out "base.rsn"
rsnote inspect "base.rsn" --json
```

将下面的原创测试动机保存为 UTF-8 的 ops.json。第一轨在第四个八分音符留空，第二轨接拍。

```json
[
  {"op":"project","bpm":100,"origin":0},
  {"op":"track.set","track":1,"voice":"pling","name":"主奏"},
  {"op":"track.add","voice":"guitar","name":"伴奏"},
  {"op":"clip.add","track":1,"start":0,"end":24},
  {"op":"clip.add","track":2,"start":0,"end":24},
  {"op":"note.add","track":1,"t":0,"k":6,"a":0.55},
  {"op":"note.add","track":1,"t":3,"k":10,"a":0.48},
  {"op":"note.add","track":1,"t":6,"k":13,"a":0.56},
  {"op":"note.add","track":2,"t":9,"k":10,"a":0.28},
  {"op":"note.add","track":1,"t":12,"k":15,"a":0.56},
  {"op":"note.add","track":2,"t":15,"k":13,"a":0.23},
  {"op":"note.add","track":1,"t":18,"k":13,"a":0.49},
  {"op":"note.add","track":2,"t":21,"k":6,"a":0.25}
]
```

将 REV 替换为 inspect 返回的 revision，每次另存或导入后重新读取。轨道编号从 1 开始，triggers 的 r 从 0 开始。改动前先检查目标范围和源工程。

```sh
rsnote edit "base.rsn" --ops "ops.json" --revision REV --dry-run
rsnote edit "base.rsn" --ops "ops.json" --revision REV --out "phrase.rsn"
rsnote inspect "phrase.rsn" --json
rsnote triggers "phrase.rsn" --audible --json
rsnote export "phrase.rsn" --mix score --audible --out "phrase.wav"
```

导入参考时用 `rsnote import "对照.mp3" --into "phrase.rsn" --revision REV --out "ref.rsn"`，再用新 revision 在 ref.rsn 上导入已对齐的 LRC。保留无原曲的工程用于作品分享。
