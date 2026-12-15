# Iowa 三角钢琴与原声吉他增补

## 同一台三角钢琴

University of Iowa Electronic Music Studios 于 2001 年 11 月录制 Steinway & Sons B 型三角钢琴，演奏者 Evan Mazunik，录音技术员 Michael Cash。学院允许将录音用于项目，无附加限制。RSNote 保留学院发布的 16 位、44.1 kHz 双声道 AIFF，并在工程和音色包中附原始来源与署名。[原录音及设备说明](https://theremin.music.uiowa.edu/mispiano.html) · [学院使用声明](https://theremin.music.uiowa.edu/mis.html)

| 录音力度 | 数量 | MIDI 键位覆盖 |
| --- | ---: | --- |
| ff | 86 | 缺 MIDI 21（A0）、23（B0） |
| mf | 85 | 缺 MIDI 21（A0）、22（B♭0）、108（C8） |
| pp | 86 | 缺 MIDI 21（A0）、24（C1） |

复核后逐键目录覆盖同一台琴的 87 个键和 257 条录音，比上一轮增加 2 键和 9 条。录音文件名、力度标签和原始字节均保留，MIDI 绑定依据相邻键与跨力度对照。高音先从两声道的响亮窗口找 2.6–4.6 kHz 谱峰，以免先到的机械声被当成音头。低音依据多根低阶谐波的间距，避免把最响泛音当基频。

| 学院文件标签 | 核验与处理 |
| --- | --- |
| ff A0、pp B♭0 | 都有间隔约 28.8 Hz 的谐波，如 86.4、115.5、144.4、173.4 Hz，较接近实际 B♭0。两档各有原录音。pp 文件从学院原站取得 6,329,722 字节完整 AIFF。 |
| ff B♭0、ff B0、ff C1 | 三份均有 97.3、130.0、162.6、195.5 Hz 的一组谐波，间隔约 32.5 Hz，对应 C1。保留原有 ff C1，ff B♭0、B0 不入目录。 |
| pp B0、pp C1 | 两份都有约 30.7 Hz 的谐波间隔。保留原有 pp B0。 |
| ff、pp B♭7 | 实测主音均约 3.84–3.86 kHz，介于同档 A7 的约 3.61 kHz 与 B7 的约 4.04 kHz。两个原档按 B♭7 入选。 |
| mf G♭7 | 原站这份文件与 ff G♭7 的 SHA-256 完全一致，保留现有 ff 原件。 |
| mf G7、A♭7、A7、B♭7、B7、C8 | 主音约 3.02、3.19、3.38、3.61、3.85、4.04 kHz，对应 G♭7、G7、A♭7、A7、B♭7、B7。按实测 MIDI 102–107 绑定。 |
| ff、mf、pp A0 及 mf B♭0 | 原站仅列 ff A0，实测接近 B♭0。其余所列档位的同名取次缺失。 |

从音头起点做半秒音形对齐，ff B♭0 和 ff B0 的同声道相关系数为 1.0000，ff B♭0 对 ff C1 换声道后为 0.9749。pp C1 和 pp B0 同声道也为 1.0000。作为对照，ff A0 和 pp B♭0 的最大相关为 0.5845，支持两条分别以不同力度录下的 B♭0。

旧工程和音色 ZIP 若已保存旧镜像的 mf B7 到 MIDI 107，回读仍保留原键位与录音。新下载中，MIDI 106 的 mf 与 MIDI 107 的 mf 使用上表的实测绑定。

ff 来自固定提交的未编辑 AIFF 镜像。mf 与 pp 优先使用固定提交的 Git LFS 镜像，新增的 pp B♭0 与重新绑定的 mf B♭7 使用学院原站。源文件名、MIDI 键位、字节数、时长与 SHA-256 见[逐条目录](../app/domain/sample-recordings-iowa.ts)。[ff 未编辑镜像](https://github.com/daviddeborin/Piano-Sounds-High-Quality-/tree/7d1681616cf67efb7030bbc0b8d384b15359d25a/UNEDITED%20Sounds%20%28aiff%29) · [pp/mf 原档镜像](https://huggingface.co/datasets/sondalex/university-iowa-piano-samples/tree/d07338d0e2752c4ad3ada1c094e1fec5a85abd79/university_iowa)

目录要求明确填 MIDI 键或范围，也可加力度筛选。仅对目录中来源和 SHA-256 匹配的 Iowa AIFF 启用 16 MiB 和 90 秒原件上限。工程音色 Base64 总量和音色 ZIP 导入均仍限 32 MiB。钢琴长录音可按曲目需要挑选按键和力度，或使用独立音色分包。工程、离线试听与音色 ZIP 保留完整原件。结构资源包以原速输出实际用到的单声道 Ogg，完整长度保留。

```text
rsnote samples cache --public recorded-iowa-steinway-b --roots 24 --public-velocity 0.85
rsnote samples add 原工程.rsn --voice harp --public recorded-iowa-steinway-b --roots 24 --public-velocity 0.85 --out Iowa-C1.rsn
rsnote samples preview Iowa-C1.rsn --voice harp --midi 24 --velocity 0.85 --out Iowa-C1.wav
rsnote samples pack Iowa-C1.rsn --out Iowa-C1.zip
rsnote samples import 其他工程.rsn --file Iowa-C1.zip --out 加入C1.rsn
rsnote samples cache --public recorded-iowa-steinway-b --roots 22 --public-velocity 0.2
rsnote samples cache --public recorded-iowa-steinway-b --roots 106 --public-velocity 0.5
```

## 三角钢琴自然短奏

同琴真实短奏仍缺。这次核对的 Iowa 三档录音为常规逐键击奏，未提供单独短奏取次。FreePats 的 Salamander 为小三度间隔录音，YDP 原档经选样配区，也缺同一台琴的逐键短奏。RWC 确有三台三角钢琴各 88 键、三档独立短奏，公开再分发授权未核实。PianoUPM 收录真实短奏，许可只适用于非商业研究。PianoNotesCollection 的 CC BY 数据经实际读取 ZIP 文件目录，声学录音位于大型 Pickle 文件，公开记录缺少逐键短奏的取次说明。上述来源均未加入短奏层。[FreePats 原始资料](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) · [RWC 录音清单](https://staff.aist.go.jp/m.goto/RWC-MDB/rwc-mdb-i-all.html) · [PianoUPM 许可](https://www.etsist.upm.es/estaticos/pianoupm/PianoUPM_License.pdf) · [PianoNotesCollection](https://zenodo.org/records/7620389)

另列两套源于各自同一台琴的候选。City Piano 作者公布 Baldwin Baby Grand 四档、每键释音和公有领域声明，独立自然短奏尚待核验。Meta Piano 是另一台有毡条的立式钢琴，ZIP 目录核验了 88 键和四档原始 WAV，可按键制作独立的 RSNote 包，做法见 [P0 实录音源](P0实录音源.md)。两套录音均独立于 Iowa。[City Piano 作者说明](https://bigcatinstruments.blogspot.com/2015/) · [Meta Piano 发布原档](https://github.com/facebookincubator/Meta-open-sound/releases/tag/meta-piano-v1.0.0)

## 原声吉他真实扫弦

公共目录新增同一发布者录制的 D 大三和弦掌闷扫弦，MIDI 50 固定触发，下载版本为 0.662 秒的 Freesound HQ MP3。此前的自然 C 大三和弦保留其目录键和录音。[D 大三和弦，CC0](https://freesound.org/people/spitefuloctopus/sounds/315705/)

另交付可离线导入的六条扫弦 ZIP。包内包含上述 C 与掌闷 D，以及 eqavox 的 Am、C、Em/B、G/B。eqavox 的录音支持按其四次实际扫弦的安静间隔分离，以原速解码为双声道 PCM。分界位于 6.4、13.75 和 20.3 秒，分别保留四次演奏的音头与衰减。触发键为和弦标识。转位与和弦种类由实际录音的低音和和声音级复核，当前每种原奏一档。包旁保留来源 HQ MP3、逐条导入映射和校验结果。[eqavox 原始发布页，CC0](https://freesound.org/people/eqavox/sounds/683953/)

扩展包在原六条上增加三条。FenrirFangs 六弦齐扫保留完整 HQ MP3，目录键 `recorded-acoustic-open-strum`，MIDI 40、`strum-all-strings`。jay_mar 同一把原声吉他的两次 Em 扫弦取自 29.55–36.13 秒和 17–26.5 秒，右声道峰值分别约为 −6.0 dBFS 和 −0.2 dBFS。两段在安静处切分，以原采样率解码，保留各自的音头、余音和相对幅度。它们同用 MIDI 52、`strum-em`，用 0.25 和 0.75 触发。两作者的扫弦方向均未标注。[FenrirFangs 六弦齐扫，CC0](https://freesound.org/people/FenrirFangs/sounds/234738/) · [jay_mar Em，CC0](https://freesound.org/people/jay_mar/sounds/566172/)

~~~text
rsnote samples add 示例.rsn --voice guitar --public recorded-acoustic-open-strum --roots 40 --out 六弦齐扫.rsn
rsnote samples import 示例.rsn --file acoustic-strums-recordings.zip --out 扫弦.rsn
rsnote samples preview 扫弦.rsn --voice guitar --midi 52 --articulation strum-em --velocity 0.25 --out Em-轻.wav
~~~

## 复验

在 `app/` 运行 `node scripts/audit-iowa-labels.ts` 获取上表及相邻对照的 33 份原站 AIFF 和 `iowa-labels.json`。可传已下载的同名原档目录作为唯一参数，在禁网环境复算两声道频谱、SHA-256 和 `iowa-correlation.json`。脚本写进独立的 `test-output/iowa-labels-*`。

运行 `node tests/extended-recordings-evidence.ts` 可按需核验上述补录和旧目录的 C1、C4 三档、C8，以及三条公共扫弦和两份序列源文件。独立的禁网进程回读 Iowa 分包和九条扫弦包，按原档摘要和零移调核验渲染、检验 A0 缺键报错与旧 mf B7 包的兼容。C1 结构资源包只含选中的 Ogg，完整时长 49.7923 秒。源文件、映射、项目、音色 ZIP、试听 WAV 和 `verification.json` 同存于 `test-output/iowa-and-strums-*`。

本轮学院原站的直接重复下载超时。改用 `--archive-dir 已下载的原档目录` 复验时，从已有原站文件读取 pp B♭0 与 mf B7，仍经过公共音色 SHA-256 校验；其余镜像与 Freesound 发出 18 次在线请求，后续工程回读和导出发出 0 次请求。现成 ZIP 可直接离线导入。

`node tests/extended-recordings-browser.ts <Iowa C1 回读工程>` 使用无头浏览器和离线音频上下文核对原档的双声道、完整时长与零移调选样。
