## 这一版

- 首页可直接试听原创八轨曲目《山谷来信》，暂停或继续。打开副本即可改编，不需要额外下载。
- 山景随指针轻移，点阵随旋律亮起。开启系统的减少动态效果选项后，山景保持静止。
- 最近工程列表两侧留出相同间距，长名称自动省略，日期保持完整。
- Windows 安装向导显示当前步骤和动态进度，Mac 提供 Apple 芯片与 Intel 两种安装包。

## 选择安装包

| 电脑 | 下载文件名末尾 |
| --- | --- |
| Windows 64 位 | `-x64.exe` |
| Mac · Apple 芯片（M 系列） | `-arm64.pkg` |
| Mac · Intel | `-x64.pkg` |

在 Mac 的苹果菜单中选择「关于本机」即可查看芯片。安装包由 GitHub Actions 分别构建，SHA256SUMS.txt 提供校验值。Windows 安装包未签名，macOS 应用采用本地临时签名，PKG 未经 Developer ID 签名和 Apple 公证。系统可能弹出来源警告或阻止安装。

## 安装与启动

- Windows 安装向导可选择安装位置，默认添加桌面快捷方式和开始菜单入口。完成后可直接打开 RSNote。
- Mac 安装到「应用程序」。默认创建桌面链接，可在「安装类型」的自定义选项中取消。桌面不可写时请从「应用程序」启动。
- 两个平台均提供独立命令行。新开终端运行 `rsnote doctor`，在首页的「命令行与 Skill」中选择助手。
- 新建工程时选择 Minecraft Java 版本，可从 Mojang 获取对应音色和方块贴图，也可暂不下载，使用内置合成试听。安装包不含游戏素材与私人歌曲。

[使用指南](https://github.com/SquirrelSong5/RSNote/blob/main/docs/使用指南.md) · [命令行和 Skill](https://github.com/SquirrelSong5/RSNote/blob/main/docs/命令行.md)
