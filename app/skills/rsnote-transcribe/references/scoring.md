# 从素材到第一句

以下各节按需选用。示例以 Java 26.1.2 为例，换成目标版本。输出选空闲路径。`REV` 必须换成**本次输入工程**的 revision，另存后重新 inspect。轨号从 1 开始，音色索引 i 与触发轨号 r 从 0 开始。1 刻 = 0.1 秒，范围含起不含止。每次先预演支持 `--dry-run` 的写操作，再以相同参数、同一源版本另存。保留原谱和上一次接受的工程。

## 谱面先读行，再选声部

桌面用「导入素材」或拖入一份 MIDI/NBS，在映射窗口勾选行、保留映射或指定音色。主页导入新建，工作室内追加轨道。按乐句移八度默认开启，取消为逐音折回。CLI 可先做一份全行对照，选用其中的行重新从原谱导入。只要部分声部时不要把所选行再追加到全行对照里。

```sh
rsnote import "song.mid" --game 26.1.2 --out "map.rsn"
rsnote inspect "map.rsn" --json
rsnote inspect "map.rsn" --track 1 --start 0 --end 24 --json
rsnote adapt health "map.rsn" --json
rsnote import "song.mid" --game 26.1.2 --track 1 --out "lead.rsn"
rsnote inspect "lead.rsn" --json
```

- MIDI 支持按拍计时的格式 0/1。按文件轨、轨内有音通道首次出现顺序拆行，空速度轨不占行。同一通道中途换程序仍可逐音不同。读 `notes[].source` 的 track、ch（均从 0）、program、key、vel 和 tick。程序近似映射，ch=9 按鼓类映射，原鼓键看 key，不能当旋律 MIDI。踏板与弯音没有还原。配对关音可留下 end 和 duration（时长为红石刻），不会自动生成 tail。
- MIDI 速度变化已计入 `source.time`（精确红石刻）。桌面和 CLI 从 MIDI 新建时，用所选源行中排在最前一行的首音速度设置网格，BPM = 60000000 / `source.micros`。首音之前没有速度事件时为 120 BPM。速度超出 20–350 BPM、导入 NBS 或直接新建空白工程时，网格默认为 100 BPM。追加到已有工程时保留原网格。变速曲要逐音核对来源时间，不能用一个 BPM 推算全曲。
- NBS 读非空层，按首次遇到的顺序，原层号见 source.layer（从 0）。按头部每秒刻数折算时间，逐音原版音色与音量、层音量参与映射。逐音 pan、fine 留在来源，不能据此假定试听还原了声像或微调。自定义乐器会拒绝导入。和弦可能分散在多层。
- 对照每音 `t` 与 `source.time`、`i/k` 与 `source.midi`。刚导入时 `residual = source.time − t`。量化、整句移八度和逐音折回都可能改变关系，后续编辑后来源值仍可能指向旧位置。按实际音色判断，轨道默认音色不能代表全轨。

以下例子假定另有一份 NBS，第 2 行是缺失的低音。两种追加方式任选其一，输出为平行版本。`--track` 选解析后的源行，省略导全部；`--voice` 强制所选音符统一音色，省略沿用映射。追加从谱面自身时间开始，不自动接在歌尾。`adapt import` 必须有现成工程，另可加 `--fold` 比较逐音折回。普通 `import` 可新建或 `--into`，也支持原曲和 LRC。

```sh
rsnote import "song.nbs" --track 2 --voice bass --into "lead.rsn" --revision REV --out "append.rsn"
rsnote adapt import "lead.rsn" --file "song.nbs" --track 2 --voice bass --revision REV --dry-run
rsnote adapt import "lead.rsn" --file "song.nbs" --track 2 --voice bass --revision REV --out "pair.rsn"
```

## 只有录音

```sh
rsnote import "ref.wav" --game 26.1.2 --out "audio.rsn"
rsnote inspect "audio.rsn" --json
rsnote adapt preview "audio.rsn" --start 10 --end 30 --speed 0.8 --loops 2 --out "slow.wav"
rsnote adapt analyze "audio.rsn" --start 10 --end 30 --out "raw.json"
rsnote stems "audio.rsn" --stem melody --start 10 --end 30 --analyze --out "band.wav" --json
```

音频导入只建立参考，空白旋律轨仍在。CLI 支持 WAV、MP3、Ogg Vorbis、FLAC。按乐句改范围，analyze 一次最多 300 秒。preview 处理参考音频，stems 是可选的近似频段对照。先找强拍与低音换根，再区分主音、泛音、颤音和混响。回听原混音，复核旋律、和弦转位和同音再次起奏。BPM 可能为空或半倍、双倍，置信度只供排序。

将 raw.json 的 revision 原样保留，另存 UTF-8 checked.json，只保留校准过的 notes。每项如 `{"t":10,"midi":69,"a":0.55}`，t 已是工程绝对整数刻，不再加选区起点。相邻窗口只取各自负责的起音，接缝处核对上一音是否仍在持续。无可靠候选则不写。以下操作把候选追加为新轨；它不会与已有轨自动去重，也不替换选区。重复试写从相同基线另存。后续乐句若要接到同轨，改用 clip.add 和 note.add，在目标时间留足片段空间。

```sh
rsnote adapt write "audio.rsn" --file "checked.json" --mode melody --voice harp --revision REV --dry-run
rsnote adapt write "audio.rsn" --file "checked.json" --mode melody --voice harp --revision REV --out "take.rsn"
rsnote inspect "take.rsn" --track 2 --start 10 --end 30 --json
```

## 已有谱与原曲

从源文件新建时可一次选入乐谱、原曲和歌词。例如，确定第 1 行是主奏、第 3 行是伴奏后，可运行 `rsnote import "song.mid" --parts 1=harp,3 --fit phrase --audio "ref.wav" --shift -2 --lyrics "words.lrc" --game 26.1.2 --out "mixed.rsn"`。第 3 行沿用映射。`--parts` 不能和 `--track` 或 `--voice` 同用。`--fit note` 改为逐音折回。偏移只移动原曲，负值提前，歌词和谱面时间不变。

已有工程只缺原曲时，按下例单独导入，避免重复追加谱面。确实需要追加缺失声部时，用 `--into` 和 `--revision` 替换 `--game`，明确指定缺失的源行。

```sh
rsnote inspect "pair.rsn" --json
rsnote import "ref.wav" --into "pair.rsn" --revision REV --out "mix.rsn"
rsnote inspect "mix.rsn" --json
rsnote export "mix.rsn" --start 0 --end 24 --mix ref --out "ref-preview.wav"
rsnote export "mix.rsn" --start 0 --end 24 --mix score --audible --out "score-preview.wav"
rsnote export "mix.rsn" --start 0 --end 24 --mix mix --audible --out "mix-preview.wav"
```

已有正确参考时跳过导入。重新导入会替换原曲，未指定 `--shift` 时偏移归零。用首、中、尾三个共用重拍核对。若录音重拍在第 8 刻，谱面在第 10 刻，且各处差相同，副本用 edit 操作 `[{"op":"project","shift":2}]` 设绝对偏移。已有偏移时按当前残差修正。越往后差越多，检查拍速或版本。仅部分错位，按段重找锚点。不要同时移动参考和谱面。

对准后才分析缺口。将候选的 t、原 MIDI、音程方向与各轨 inspect、实际 triggers 对照。相差八度、不同音色、相邻刻和 tail 也可能在表达同一声部。已存在的音先核对移拍、力度或配器；只把缺失动机写入新轨。段落不同的录音可作配器参考，不能用全曲统一速度强行对齐。

## 时序与音域

四分音符每拍 600/BPM 刻。以强拍 A 秒为锚，距离 b 拍的起音取 `round(10 × (A + b × 60/BPM))`。同拍共用结果，勿累加舍入后的间隔。100 BPM 的八分音符为 3 刻，十六分音符为 1.5 刻。遇到重合先听重音、切分和装饰，再决定是否删减。变速段分开定锚。

调音值 k=0…24。标称低端 L 分别为 bass 30、guitar 42、harp/pling 54、flute 66、bell/chime 78。按实际逐音 ID 和采样核实。给定乐句最低 p、最高 q，可完整放入的半音偏移区间为 `[L−p, L+24−q]`。例 49…66 放入 pling 可升 5…12，保调选升 12。跨度超 24 先试分句交接，避免每个低音都跳八度。打击乐另听。

只有允许整曲改变时才试 `rsnote adapt fit "pair.rsn" --original --speed 1 --dry-run --json`。--original 从来源音高重算，可能撤掉有意移调。默认按当前 t 加 residual 重排，--grid 忽略余量。改网格 BPM 不会重排音符。变速倍率为目标速度 / 原速度，已有参考要同步试听时加 --sync-ref，另存前核对独立录音、歌词、舞台和标记。独立录音不随起点一起伸缩。局部问题按[试听和回退](cases.md)处理。
