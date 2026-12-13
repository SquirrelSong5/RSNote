# 更换音频库并重新构建 RSNote

桌面版与独立 CLI 都使用预打包的音频模块。仅替换 node_modules 中的底层库不会更新这些模块。以下步骤在一份独立的构建副本中进行，无需项目私钥。原始版权和许可见同目录 NOTICE.txt 及各组件声明，第三方源码保留各自许可。项目仓库为 https://github.com/SquirrelSong5/RSNote 。

1. 使用分发目录 licenses/sources/application.zip 解压出的对应源码，或与该构建匹配的项目源码。进入 app 目录，准备 Node.js 24 或 26 和 npm。运行 `npm ci` 安装锁定依赖（需要联网或已有缓存）。以下命令均从 app 运行。
2. 新建空目录 `mkdir relink`，运行 `tar -xzf licenses/sources/relink.tar.gz -C relink`。其中 codec-parser 为 2.5.0 的 npm 源码，packages 为 audiojs 的解码入口和辅助源码，flac 为其预打包使用的 0.2.10 源码，wrapper 为 wasm-audio-decoders 中构建 mpg123 所需的文件。可直接修改 relink/codec-parser。若要更换 mpg123，请先执行下节步骤。
3. 运行 `node scripts/relink.js`。此步骤以本地源码重建 MP3、FLAC 和 Vorbis 三个模块，覆盖此构建副本中 node_modules/@audio 下对应的生成文件。再次执行 npm ci 会重置这些文件。
4. 在 Windows x64 上运行 `npm run pack` 生成含 CLI 的桌面目录版，或在独立的干净目录运行 `npm run build:cli` 只生成 CLI。输出目录须未被占用。可直接运行目录版，不必制作安装器。重新分发修改版时应提供与修改版本对应的源码、变更说明和适用许可，随附的原版源码归档不会自动吸收你的本地修改。

## 从 C 源码重建 mpg123

使用上游说明的 Linux 或 WSL 环境，准备 GNU Make、Autotools、libtool、Node.js、npm 和已激活的 Emscripten 4.0.7。使用独立的 Linux 构建目录，避免跨系统复用 node_modules。

- 进入解出的 relink/wrapper，执行 `mkdir -p modules/mpg123 src/mpg123-decoder/dist demo`，将 licenses/sources/mpg123-08247b3.tar.gz 用 `tar -xzf <归档路径> --strip-components=1 -C modules/mpg123` 解出。这是上游所固定的 mpg123 子模块，完整提交号见 NOTICE.txt。
- 在 wrapper 中运行 `npm install`，再执行 `npm --prefix src/common install` 和 `npm --prefix src/mpg123-decoder install` 安装这两个子包的依赖。编辑 modules/mpg123 中的库源码，然后运行 `make mpg123-configure` 和 `make mpg123-decoder`。Makefile 同时包含其他解码器的目标，本归档仅为此目标准备。详细工具要求见 wrapper/README.md。
- 把新生成的 src/mpg123-decoder/src/EmscriptenWasm.js 复制到 Windows 构建副本的 app/node_modules/mpg123-decoder/src/EmscriptenWasm.js，继续执行第 3、4 步。
