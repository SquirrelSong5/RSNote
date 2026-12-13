## 1.3.0 新功能

- 首页只保留原创八轨示例《山谷来信》。试听时，八条音轨共同驱动字符山景。
- 音轨栏可直接添加原曲和创建分组，支持改名、成员管理、折叠和整组静音。
- 「设置」可选择默认工程保存目录、外观和更新方式。在「文件」中可以直接定位工程。
- 旧版需手动升级一次。此后客户端自动检查并下载匹配的正式版，验证签名和文件哈希，等你确认后才安装。Windows 安装版更新后自动重启，Mac 需在系统安装器中确认。
- CLI 示例请使用 `--template sample`。已保存的小样仍然可用。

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
