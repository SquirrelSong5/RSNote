# 试听、修改、继续

## 在同一句上比较

桌面已打开目标工程时，用 `desktop status` 核对版本、`desktop edit` 修改、`desktop undo` 回退。下面的文件写入示例限离线或用户明确要求的后台多文件任务。下面沿用 [选轨示例](scoring.md) 的 lead.rsn，假设第 1 轨在第 0 刻有起音，确认后把 REV 换成其 revision。先听原句，再只改一个因素。需要听采样衰减时把范围向前后扩展，输出文件名保持不同。

```sh
rsnote inspect "lead.rsn" --track 1 --start 0 --end 24 --json
rsnote export "lead.rsn" --track 1 --start 0 --end 24 --mix score --audible --out "before.wav"
rsnote propose "lead.rsn" --track 1 --start 0 --end 1 --voice guitar --revision REV --out "color.rsnp"
rsnote export "lead.rsn" --proposal "color.rsnp" --track 1 --start 0 --end 24 --mix score --audible --out "color.wav"
```

换音色后核对实际音区，不假定绝对音高不变。`--track` 与 `--audible` 合用时，该轨必须可听。去掉 --track 可听合奏，先用 `rsnote cues list "lead.rsn" --json` 检查独立人声和音效，它们也可能进入 score 混音。参考原曲另用 --mix ref。同一乐句按听感响度匹配，速度不同时重定边界。

- **跳八度或抢拍**　核对原始起音和当前音区，先听相邻音的走向，尝试换整句音区。只需移拍时将 propose 的 --voice guitar 改成 --shift 1 并换输出名，检查片段边界和同刻冲突。
- **像断了**　比较独奏和合奏。独奏断查折回、过短衰减、换气与弱起；合奏断先听低音或装饰是否遮住旋律。句尾可让伴奏接拍，确认需要持续才试补音。下例在本次新建的工作稿上试验轮奏，不能把所有 MIDI 时长照搬成重触发。
- **继续写**　从已接受的版本读最后一个动机和下一片段边界，复用一次节奏并改变回答句尾音。确认目标范围为空，再在现有片段内写音或新增不重叠片段。不要重复导入前一段。若只想调整已有音，用具体 ids，范围编辑会同时改动该轨范围内的和弦。

把下列操作存成新建的 ops.json。这里假定第 0 刻只有一个需修改的音。

```json
[{"op":"note.set","track":1,"start":0,"end":1,"tail":{"kind":"repeat","ticks":4,"step":2}}]
```

```sh
rsnote edit "lead.rsn" --ops "ops.json" --revision REV --dry-run
rsnote edit "lead.rsn" --ops "ops.json" --revision REV --in-place
rsnote export "lead.rsn" --track 1 --start 0 --end 24 --mix score --audible --out "repeat.wav"
rsnote inspect "lead.rsn" --track 1 --start 0 --end 24 --json
```

不采用本轮修改时，先用 `rsnote history "lead.rsn" --json` 核对最近一次确为本轮操作，再用 `rsnote undo "lead.rsn" --revision REV --in-place` 回退。文件历史最多 32 步。只有采纳建议后才用 `rsnote apply "lead.rsn" --proposal "color.rsnp" --revision REV --in-place`。若原建议已过期，重读、重新对齐并生成建议。

## 复核红石和材料

```sh
rsnote triggers "lead.rsn" --start 0 --end 24 --audible --json
rsnote build check "lead.rsn" --start 0 --end 24 --mode full --json
rsnote build materials "lead.rsn" --start 0 --end 24 --mode full --json
rsnote build materials "lead.rsn" --start 0 --end 24 --mode natural --json
```

按工程当前静音、独奏筛选后，只数 a>0 的触发。full 含自动补音，natural 用自然音作成本对照。核对同版本、同区间和相同布线的 hits、materials.note_block、各底座、中继器、红石线、blockCount 和 size。检查 valid 和 issues，不能只看进程退出码。局部试算不代表整首，交付前去掉起止参数复查全曲，按实际可用方块与场地判断。默认按完整触发交付。用料或场地受限时列出实际用量与尺寸，请创作者决定是否调整，未经确认不要删音或取消延音。程序校验不能替代游戏内测试。

可选只读脚本需 Node.js 24+ 和 PATH 中可信的 rsnote，在可信目录运行。无 Node 就用上面命令和 inspect。替换两个绝对路径，--lead 指工程轨号，--build 追加 full 材料检查。空区间或无法布线时先去掉 --build 查触发，再单独查 build 错误。

```sh
node "<技能目录>/scripts/check_score.ts" "<制作目录>/lead.rsn" --lead 1 --start 0 --end 24 --build
```

- audibleHits、peakTicks 与 gaps 看实发密度。gaps 每项为前起音、后起音、相距刻数，不含首尾。间距不等于静音。auxPercent 只计 aux 标记，与听感响度无直接比例。
- sameVoiceKeyExamples 按“刻/音色索引/k”列出重复次数。oneTickPairs 和 polyphonicTicks 可定位装饰、补音或重叠，不自动判错。没有命中也需听异色同音和八度。
- lead 的 visibleNotes 是谱面可见音，独立于静音。largestOnsetDeltas 的 sourceTick 是 source.time，deltaMs 为当前减来源，正数表示更晚。改速、移拍或复制后不能全归咎于量化。sourceMidi、currentMidi 只比较可配对的标称旋律音，旧工程的 guide 来源仅作参考。outsideCurrentVoice 看原调是否越界，changedPitch 看实际变化。鼓键、未知音色和自定义采样须另查。
- build.matches 仅对照触发数。检查材料和有效性后，再决定能否交付。

## 可复现的小例

项目内 `app/tests/transcribe.test.ts` 的三行 MIDI 例中，首音跨变速点持续 5 刻，原键 45 到 harp 变成 57。下一音 72 本就在 flute 音区，按乐句一起升到 84。说明只看“越界 1 音”会漏掉另一次移调。外部转谱时，若片段从第 10 刻开始，片段内相对第 0 刻对应工程第 10 刻。已按工程计时的音符不要再加一次偏移。这些数值只用于复现，不能当验收阈值。
