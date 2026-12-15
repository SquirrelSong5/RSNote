# Minecraft Java 实机验证

## 服务端实测（无头、静音、须显式提供测试目录）

`server-verify.ts` 用当前开发版 CLI 生成 `heads` 交付包，再用 Mojang 官方专用服务端在隐藏进程中加载。服务端只监听 127.0.0.1，不连接客户端，不读取账户或令牌，不使用音频设备。

脚本不会代任何人同意 Minecraft EULA，也不写 `eula.txt`。运行者须自行准备一个专用空目录，阅读并同意 [Minecraft EULA](https://aka.ms/MinecraftEULA) 后，亲自在其中写入含 `eula=true` 的 `eula.txt`，再通过 `--server-dir` 传入。

```sh
# 在 app/ 下运行。服务端 jar 从 piston-data.mojang.com 下载并核对 SHA1。
node tests/minecraft-java/server-verify.ts \
  --server-dir <已由本人同意条款的专用测试目录> \
  --jar <server.jar> \
  --java <Java 25 的 java.exe> \
  --out test-output/minecraft-java/run1 \
  [--project 工程.rsn]
```

- 缺少 `--server-dir`、目录中没有 `eula.txt`，或其中不是 `eula=true` 时，输出 `SKIP` 并以 0 退出。此时不启动服务端，也不创建或写入任何文件。
- 每次使用新的专用测试目录和新的输出路径。测试目录只接受普通的 `eula.txt` 和可选的 jar。若目录中已有 `server.properties`、世界或其他配置，脚本以 2 退出。`eula.txt` 可有注释，须只有一项明确设置。
- 运行会在测试目录中新建 `server.properties`，服务端会解出 `libraries/` 和 `versions/`，世界放在 `rsnote-worlds/`。
- 全部通过时以 0 退出，有失败项时以 1 退出。

默认工程为 `docs/examples/three-notes.rsn.json`（26.1.2，`heads`，竖琴三音，间隔 12 红石刻）。

本轮历史报告来自旧版脚本。它曾在 `test-output/minecraft-java/run1/run/` 里主动写入 `eula.txt`，随后以该临时目录作为服务端工作目录。早先记录和本轮复核均只在测试输出范围发现该写入的证据，两个已知客户端安装位置的 `eula.txt` 扫描均无结果。历史临时目录已在此前清理。本轮仅复核已保存的停服日志和本机进程，未再次启动服务端。

同一个世界里放置三组相同结构，按同一游戏刻按下三个启动按钮：

| 变体 | 音符盒上方 | 用途 |
| --- | --- | --- |
| a | 交付包生成的玩家头颅（`note_block_sound` 和 `profile.texture`） | 透明覆盖关、开的共同世界状态 |
| b | 普通玩家头颅，无声音数据 | 普通头颅对照，同款底座 |
| c | 空气 | 无头颅对照，同款底座 |

透明覆盖只改客户端贴图，服务端世界状态与覆盖开关无关。

输出：

- `server-report.json`：方块实体数据、`instrument` 状态、碰撞探针落点、每个音符盒的首次上升沿游戏刻、上升次数和复位状态。
- `server.log`：服务端控制台完整日志。
- `bundle/`：本次生成的交付包和解包文件。
- `world-rsnote-heads/`：放置好的世界，可交给客户端复测。

计时方法：数据包每刻轮询 `note_block[powered=true]`，记录上升沿的 `time query gametime`。按钮通过 `setblock` 设为按下状态，20 游戏刻后松开，与石按钮一致。

## 客户端复测（需要已登录的合法客户端，在隔离桌面或一次性环境中进行）

服务端无法观察渲染、粒子和声音。复测包位于 `test-output/minecraft-java/client-kit/`：

- `saves/RSNote-heads-test/`：已放置 a、b、c 三组的世界。
- `resourcepacks/resources.zip`、`resourcepacks/transparent-heads.zip`：与结构同次生成。

步骤：

1. 用一次性游戏目录（`--gameDir` 指向空目录）启动 Java 26.1.2，不要使用日常存档目录。关闭或静音系统输出，改用客户端日志（`logs/latest.log`）和字幕（选项 → 音乐和声音 → 显示字幕）记录声音。
2. 复制 `saves` 和 `resourcepacks`。进入世界后对局域网开放并允许作弊，传送到 `/tp @s 7 -55 -4`。
3. 依次截图四种配置，视角固定在 `/tp @s 7 -55 -4 0 30`：
   - 透明覆盖关：只启用 `resources.zip`。
   - 透明覆盖开：`transparent-heads.zip` 放在 `resources.zip` 上方。
   - 普通头颅：看 z=24 一组，传送 `/tp @s 7 -55 20 0 30`。
   - 无头颅：看 z=48 一组，传送 `/tp @s 7 -55 44 0 30`。
4. 每种配置先执行 `/function rsnote_test:reset`，再执行 `/function rsnote_test:press`，记录字幕、粒子和 `F3` 准星指向的碰撞框。执行 `/scoreboard players get a0 rsn_first` 等读取计时，与 `server-report.json` 对照。
5. 记录覆盖开时头颅是否完全不可见、选框和碰撞是否仍存在、是否仍有音符粒子。

## 客户端组件离屏像素对照（26.1.2）

本轮未发现可用的隔离登录会话。官方 Quick Play 提供启动器内的世界快捷入口，客户端 JAR 中的 GameTest 主类调用 `runGameTestServer`。[Minecraft Quick Play](https://www.minecraft.net/en-us/article/quick-play-coming-java-and-bedrock-edition)

独立探针在 GLFW Null 平台用 OSMesa 24.3.4 创建内存 OpenGL 4.5 上下文，没有调用游戏启动入口。它使用原版 `MultiPackResourceManager` 查找交付包贴图，用 `SkullBlockRenderer` 创建玩家头颅模型并选择 `entity_translucent`，再用原版 Blaze3D OpenGL 后端和 `core/entity` 着色器绘制。相机、光照与视口在各组保持一致。

| 对照 | 与无头颅帧不同的 RGBA 像素数（128×128） |
| --- | ---: |
| 生成头颅，覆盖关闭 | 6,992 |
| 生成头颅，覆盖打开 | 0 |
| 原版 Steve 贴图的普通头颅 | 6,992 |
| 无头颅 | 0 |

开启覆盖时，资源管理器从 `transparent-heads.zip` 命中同一贴图，输出 PNG 与无头颅帧逐像素一致。覆盖关闭的模块头颅与普通头颅之间有 6,992 个不同像素。图像与独立探针位于 `test-output/minecraft-java/client-offscreen/`。

这项测试验证贴图覆盖和头颅绘制。世界内实际的方块实体取材、声音、粒子与选框仍须进入世界确认。最低条件是隔离桌面或一次性 VM 内已合法登录的 Minecraft Java 26.1.2、可用图形上下文、独立游戏目录和上面的复测包。验证声音时可在隔离环境中使用字幕或客户端声音事件记录。
