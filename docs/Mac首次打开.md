# Mac 第一次打开

RSNote 的 Mac 安装包还没有苹果公证。从浏览器下载后第一次打开，系统会提示「无法打开」或「无法验证开发者」。这不是安装包坏了，放行一次就好，以后升级不用再做。

![Mac 放行步骤示意图](images/mac-open-anyway.svg)

上图是示意图，不是系统截图，按钮位置以你的系统为准。

## 步骤

1. 双击下载好的 `RSNote-Setup-版本-arm64.pkg`（Apple 芯片）或 `-x64.pkg`（Intel）。看到「无法打开」的提示时，点「完成」，不要点「移到废纸篓」。
2. 打开苹果菜单 →「系统设置」→「隐私与安全性」，滚到下方「安全性」。
3. 在「已阻止……以保护 Mac」那一行，点「仍要打开」，输入开机密码。
4. 再点一次「打开」，按安装器的提示装完。RSNote 会装到「应用程序」。

装好后如果打开 RSNote 时又被拦下，在「隐私与安全性」里对 RSNote 再做一次第 3 步。

## 还是打不开

- 提示「已损坏」：重新从 [GitHub Releases](https://github.com/SquirrelSong5/RSNote/releases/latest) 下载，用同页的 `SHA256SUMS.txt` 核对文件。
- 「安全性」里没有「仍要打开」：这个按钮只在被拦下后一小时内出现，重新双击安装包后马上去找。
- 其他问题：在 RSNote 里点「帮助 → 反馈问题」，或[在 GitHub 提交](https://github.com/SquirrelSong5/RSNote/issues/new?template=install.yml)，写上在哪一步出了什么提示。
