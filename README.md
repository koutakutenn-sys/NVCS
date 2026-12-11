# NVCS v0.1 — Auto Branch Checkpoint

简体中文 · [日本語](README.ja.md) · [English](README.en.md)

NVCS 在每个标准地图选项出现前自动保存检查点。恢复后，游戏会重新打开原来的选项，你可以改选另一项或取消。

目标环境为 Windows 下 Steam 版 **SEVEN DAYS Strange Locked-Room Life** 的构建 **27112487**，使用 **RPG Maker MV 1.6.1** 和 **NW.js 0.29.0**。

## 运行隔离原型

在仓库根目录运行以下命令，并把示例路径替换为自己的 Steam 游戏安装目录。运行器使用本机安装中的引擎和指定插件，自动生成合成事件。测试程序、用户配置、存档与检查点都位于仓库的 `.sandbox` 下。

~~~powershell
$gameDirectory = 'C:\Path\To\Game'
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Interactive
~~~

1. 在合成地图按数字键 **1–6** 进入任一测试事件。
2. 在选项出现后选择一个结果。
3. 按住 **Caps Lock + Shift**，再按 **F6**。输入已保存检查点前的编号。**N** 和 **P** 用于翻页。关闭选择框可返回原场景。
4. 重新选择并观察合成分支结果。关闭窗口后可使用同一实例继续读取检查点。

使用 `-Instance` 可以建立独立历史。交互模式默认实例名为 `interactive`。

## 安装到兼容的本机副本

1. 退出游戏，将 `www/js/plugins.js` 备份到安装目录之外。
2. 将 [NVCS_Core.js](src/NVCS_Core.js) 放入副本的 `www/js/plugins/` 中。
3. 在 `www/js/plugins.js` 的 `$plugins` 数组末尾追加下面的对象，保留现有插件顺序。确认数组项之间以逗号分隔。

~~~json
{"name":"NVCS_Core","status":true,"description":"NVCS v0.1","parameters":{"Enabled":"true"}}
~~~

4. 启动游戏。标题画面和地图场景可按住 **Caps Lock + Shift** 再按 **F6**。地图正在转场时，等画面稳定后再打开。

插件在游戏内屏蔽左右 Alt，以及按住 Alt 时触发的游戏键盘动作。Ctrl 保留原有游戏功能。

地图中按 **F7** 可开启 10 倍事件快进并自动推进对话。到下一个选项或需要手动输入的窗口时会停止，再按一次 F7 也可提前停止。过场视频按原速播放。

将 `Enabled` 设为 `"false"` 或将插件的 `status` 设为 `false`，重启后即可停用。存档校验包含引擎数据版本和构建号。适用安装的 Steam 清单可读时，插件也会检查当前构建号。

重启后也可从标题画面打开检查点列表。恢复会回到所选记录对应的选项出现前。

## 数据位置

| 目录 | 内容 |
| --- | --- |
| `www/NVCS/checkpoints/` | 独立检查点。包含之前的解释器位置、父检查点、时间戳和经压缩校验的状态负载。 |
| `www/NVCS/metadata/choices/` | 每次历史选择的实际分支编号、确认或取消和父记录。重放沿用已有检查点。 |
| `.sandbox/<实例>/www/` | 隔离运行器使用的应用目录。备份某个实例的 NVCS 历史时可复制该目录下的 `NVCS`。 |

压缩负载由游戏引擎序列化并保存在本地。选择器和诊断只使用匿名标识、时间和事件位置。检查点通过临时文件写入、刷新和同目录原子更名提交。读取跳过中断残留的临时文件，恢复前验证负载校验值和解释器位置。

恢复后的共享进度在当前会话内使用独立视图。普通新游戏或成功读取普通槽位会回到原版共享存档流程。玩家当前音量、按键等偏好沿用当前设置。绑定到游戏变量的自定义配置同时保留检查点中的游戏值，直到对应游戏值随后发生变化。

## 验证和适用边界

~~~powershell
$env:NVCS_GAME_DIR = $gameDirectory
node --test tests/baseline.test.cjs tests/nvcs.test.cjs
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Baseline -Instance regression-base
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Verify -Instance regression
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Restart -Instance regression
~~~

`Restart` 使用前一次 `Verify` 的实例。独立 Node 测试需要 Node.js 18 或更高版本，并读取同一套本机引擎代码。安装路径可用 `NVCS_GAME_DIR` 指定。详细范围见[测试报告](docs/test-report.md)。

- v0.1 覆盖独立的 `102` 和由 `101` 内联触发的标准地图选择。数字输入 `103` 留待后续兼容。
- 恢复范围为引擎和已审计存档插件可保存的游戏状态，以及本机共享进度视图。视频、瞬时音效、未序列化的插件私有状态和随机数发生器位置不属于精确回放范围。
- 真实 NW.js 测试使用合成场景和选项，正式游戏进度中的全部触发位置尚未逐一验证。

## 许可证

NVCS 的源码和文档采用 [MIT 许可证](LICENSE)。游戏、引擎与第三方插件各自适用其许可证。仓库仅提供 NVCS 及合成测试，游戏运行时由测试工具从本机安装中取得。
