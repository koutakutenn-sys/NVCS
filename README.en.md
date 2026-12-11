# NVCS v0.1 — Auto Branch Checkpoint

[简体中文](README.md) · [日本語](README.ja.md) · English

NVCS automatically checkpoints standard map-event choices just before they appear. Restoring a checkpoint reopens the original prompt so you can pick a different option or cancel.

The supported target is the Windows Steam release of **SEVEN DAYS Strange Locked-Room Life**, build **27112487**, running **RPG Maker MV 1.6.1** and **NW.js 0.29.0**.

## Try it in an isolated instance

Run the following in the repository root and substitute your own game installation path. The runner uses the local engine and required plugins to run synthetic events. Its application, profile, saves, and checkpoints are kept under `.sandbox`.

~~~powershell
$gameDirectory = 'C:\Path\To\Game'
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Interactive
~~~

1. Press **1–6** on the test map to start a synthetic event.
2. Pick an option when the prompt appears.
3. Hold **Caps Lock and Shift**, then press **F6**. Enter the number next to the checkpoint. **N** and **P** switch pages.
4. When the prompt reopens, pick a different option.

Use `-Instance` to keep separate histories. The default interactive instance is `interactive`.

## Install into a compatible copy

1. Close the game and back up `www/js/plugins.js` outside the installation directory.
2. Copy [NVCS_Core.js](src/NVCS_Core.js) into `www/js/plugins/`.
3. Append the entry below to the `$plugins` array in `www/js/plugins.js`. Keep the existing entries in order and separate entries with commas.

~~~json
{"name":"NVCS_Core","status":true,"description":"NVCS v0.1","parameters":{"Enabled":"true"}}
~~~

4. Launch the game. Hold **Caps Lock and Shift**, then press **F6** to open the checkpoint picker on the title screen or the map. Wait for any map transition to finish before opening the picker.

On the map, press **F7** to advance events at up to 10× speed and automatically advance dialogue. It stops at a choice or other prompt that requires input. Press **F7** again to stop early. Videos play at normal speed.

NVCS blocks both Alt keys and Alt combinations inside the game. Ctrl retains its original behavior.

To disable the plugin, set `Enabled` to `"false"` or set the entry’s `status` to `false`, then restart. Restore checks the game data version and checkpoint build. NVCS also checks the installed build when it can read the matching Steam manifest.

## Storage and recovery

| Location | Contents |
| --- | --- |
| `www/NVCS/checkpoints/` | Compressed state, event position, timestamp, and parent checkpoint. |
| `www/NVCS/metadata/choices/` | Confirm and cancel actions with the actual branch numbers. |
| `.sandbox/<instance>/www/` | Application and data for an isolated test instance. |

Checkpoints are local and checksum-verified before restore. After a restart you can use the picker from the title screen to return to the selected choice. Restored shared progress is scoped to the replay session. Current preferences such as volume and controls are preserved.

## Tests and scope

~~~powershell
$env:NVCS_GAME_DIR = $gameDirectory
node --test tests/baseline.test.cjs tests/nvcs.test.cjs
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Verify -Instance regression
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Restart -Instance regression
~~~

The Node.js tests require version 18 or newer. Run `Restart` with the same instance as `Verify`. See the [test report in Chinese](docs/test-report.md) for test coverage.

v0.1 covers standard choice command `102` and choices attached to message command `101`. Exact restore of numeric input `103`, in-flight videos, transient sound effects, RNG position, and unserialized plugin state is outside the supported scope.

## License

The NVCS source and documentation use the [MIT License](LICENSE). The game, engine, and third-party plugins retain their own licenses. This repository contains NVCS and synthetic test fixtures. The runner obtains the game runtime from your local installation.
