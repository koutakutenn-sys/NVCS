/* global ConfigManager, Game_Message, NVCS, SceneManager, StorageManager, utakata, $gameMap,
    $gameMessage, $gameSelfSwitches, $gameSwitches, $gameVariables */
(function() {
    'use strict';

    var assert = require('assert');
    var crypto = require('crypto');
    var fs = require('fs');
    var path = require('path');
    var www = path.dirname(process.mainModule.filename);
    var handoffPath = path.join(www, 'fixture-handoff.json');
    var sharedSwitch = 21;
    var sharedVariable = 22;
    var configVariable = 211;
    var savedFiles = [
        StorageManager.localFilePath(-1),
        StorageManager.localFilePath(1)
    ];
    var beforeChoices = null;
    var preference;
    var preferenceMismatches = [];

    function fingerprint(file) {
        return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    }

    function savedFingerprints() {
        return savedFiles.concat(StorageManager.localFilePathCommonSave(false),
            StorageManager.localFilePathCommonSave(true)).map(function(file) {
            return fs.existsSync(file) ? fingerprint(file) : null;
        });
    }

    function setFixturePreferences(volume, alwaysDash, binding) {
        ConfigManager.bgmVolume = volume;
        ConfigManager.alwaysDash = alwaysDash;
        ConfigManager[preference] = binding;
        ConfigManager.save();
        assert.strictEqual($gameVariables.value(configVariable), binding);
    }

    function setSharedProgress(flag, value) {
        $gameSwitches.setValue(sharedSwitch, flag);
        $gameVariables.setValue(sharedVariable, value);
        assert.ok(utakata.CommonSaveManager.save());
    }

    function assertPreferences() {
        assert.strictEqual(ConfigManager.bgmVolume, 27, 'The current BGM preference must survive rewind');
        assert.strictEqual(ConfigManager.alwaysDash, true, 'The current input preference must survive rewind');
        if (ConfigManager[preference] !== 66) {
            preferenceMismatches.push(ConfigManager[preference]);
        }
    }

    function verifyBoundPreference(outcomes) {
        if (preferenceMismatches.length) {
            var error = new Error('The active custom preference was replaced by the restored game variable');
            error.fixtureOutcomes = outcomes;
            throw error;
        }
    }

    function checkSharedProgress() {
        assert.strictEqual($gameSwitches.value(sharedSwitch), true);
        assert.strictEqual($gameVariables.value(sharedVariable), 42);
        assert.strictEqual($gameVariables.value(configVariable), 13);
        assert.strictEqual($gameSelfSwitches.value([1, 1, 'A']), true);
        assertPreferences();
    }

    function ids(items) {
        return new Set(items.map(function(item) { return item.id; }));
    }

    async function capture(fixture, eventId, opcode, choiceIndex) {
        var saved = ids(NVCS.listCheckpoints());
        var atGeneration;
        beforeChoices = function() {
            var created = NVCS.listCheckpoints().filter(function(item) { return !saved.has(item.id); });
            assert.strictEqual(created.length, 1, 'Checkpoint must exist before Game_Message.setChoices');
            atGeneration = created[0];
        };
        try {
            assert.strictEqual(fixture.begin(eventId), true);
            await fixture.waitForChoice();
        } finally {
            beforeChoices = null;
        }
        assert.ok(atGeneration, 'Choice generation was observed');
        assert.strictEqual(atGeneration.build, '27112487');
        assert.strictEqual(atGeneration.kind, 'choice');
        assert.strictEqual(atGeneration.position.mapId, 1);
        assert.strictEqual(atGeneration.position.eventId, eventId);
        assert.strictEqual(atGeneration.position.index, 0);
        assert.strictEqual(atGeneration.position.opcode, opcode);
        assert.strictEqual(atGeneration.position.choiceIndex, choiceIndex);
        return atGeneration;
    }

    async function chooseAndVerify(fixture, checkpoint, visible, result, branch, action) {
        var existing = ids(NVCS.listChoices(checkpoint.id));
        fixture.choose(visible);
        await fixture.waitForBranch(result);
        var added = NVCS.listChoices(checkpoint.id).filter(function(item) { return !existing.has(item.id); });
        assert.strictEqual(added.length, 1, 'Exactly one record per input');
        assert.strictEqual(added[0].action, action);
        assert.strictEqual(added[0].branchResult, branch);
        assert.strictEqual(added[0].parentCheckpointId, checkpoint.parentCheckpointId);
        assert.strictEqual(added[0].previousSelectionId, checkpoint.parentSelectionId);
        assert.deepStrictEqual(added[0].position, checkpoint.position);
        return added[0];
    }

    async function restore(fixture, checkpoint, queue) {
        await fixture.waitFor(function() {
            return !SceneManager.isSceneChanging() && !SceneManager.isCurrentSceneBusy();
        }, 'scene ready to restore checkpoint ' + checkpoint.position.eventId);
        var before = ids(NVCS.listCheckpoints());
        var oldMap = $gameMap;
        var oldCallback = $gameMessage._choiceCallback;
        assert.strictEqual((queue || NVCS.restore)(checkpoint.id), true,
            'Restore must be queued for event ' + checkpoint.position.eventId);
        await fixture.waitForChoice();
        assert.notStrictEqual($gameMap, oldMap, 'Expected a rehydrated map');
        assert.strictEqual(fixture.branchResult(), 0, 'Restores the position before branch execution');
        assert.strictEqual(typeof $gameMessage._choiceCallback, 'function');
        assert.notStrictEqual($gameMessage._choiceCallback, oldCallback, 'Rebuilds the pending callback');
        assert.deepStrictEqual(ids(NVCS.listCheckpoints()), before, 'Replay reuses the checkpoint');
    }

    function queueByHotkey(checkpointId) {
        var original = window.prompt;
        var calls = 0;
        window.prompt = function(message) {
            assert.ok(message.indexOf('NVCS checkpoints') === 0);
            var selected = message.split('\n').find(function(line) {
                return line.indexOf(checkpointId.slice(0, 8)) !== -1;
            });
            assert.ok(selected, 'The checkpoint should appear in the picker');
            calls++;
            return selected.split('.')[0];
        };
        try {
            sendKey('keydown', { keyCode: 20, code: 'CapsLock' });
            var keydown = sendKey('keydown', { keyCode: 117, code: 'F6', shiftKey: true });
            sendKey('keyup', { keyCode: 20, code: 'CapsLock' });
            assert.strictEqual(keydown.defaultPrevented, true);
            assert.strictEqual(calls, 1);
            return SceneManager.isSceneChanging();
        } finally {
            window.prompt = original;
        }
    }

    function sendKey(type, properties) {
        var event = new Event(type, { bubbles: true, cancelable: true });
        Object.keys(properties).forEach(function(key) {
            Object.defineProperty(event, key, { value: properties[key] });
        });
        document.dispatchEvent(event);
        return event;
    }

    function verifyAltFiltering() {
        Input.clear();
        assert.strictEqual(Input.keyMapper[18], undefined);
        assert.strictEqual(sendKey('keydown', { keyCode: 18, code: 'AltLeft', altKey: true }).defaultPrevented, false);
        sendKey('keydown', { keyCode: 13, code: 'Enter', altKey: true });
        Input.update();
        assert.strictEqual(Input.isPressed('control'), false);
        assert.strictEqual(Input.isPressed('ok'), false);
        sendKey('keyup', { keyCode: 13, code: 'Enter', altKey: true });
        sendKey('keyup', { keyCode: 18, code: 'AltLeft' });
        sendKey('keydown', { keyCode: 17, code: 'ControlLeft', ctrlKey: true });
        Input.update();
        assert.strictEqual(Input.isPressed('control'), true);
        sendKey('keyup', { keyCode: 17, code: 'ControlLeft' });
        Input.clear();
    }

    async function verifyFastForward(fixture) {
        var scene = SceneManager._scene;
        var update = scene.updateMain;
        var multiply = scene.updateMainMultiply;
        var ticks = 0;
        var peak = 0;
        var before = ids(NVCS.listCheckpoints());
        scene.updateMain = function() {
            ticks++;
            return update.apply(this, arguments);
        };
        scene.updateMainMultiply = function() {
            ticks = 0;
            var result = multiply.apply(this, arguments);
            peak = Math.max(peak, ticks);
            return result;
        };
        try {
            assert.strictEqual(fixture.begin(7), true);
            assert.strictEqual(sendKey('keydown', { keyCode: 118, code: 'F7' }).defaultPrevented, true);
            await fixture.waitForChoice();
            assert.strictEqual(peak, 10);
            var checkpoint = NVCS.listCheckpoints().find(function(entry) {
                return entry.position.eventId === 7 && !before.has(entry.id);
            });
            assert.ok(checkpoint);
            assert.strictEqual(NVCS.listChoices(checkpoint.id).length, 0);
            assert.strictEqual(fixture.branchResult(), 0);
            await chooseAndVerify(fixture, checkpoint, 1, 21, 1, 'confirm');
        } finally {
            scene.updateMain = update;
            scene.updateMainMultiply = multiply;
        }
    }

    async function verify(fixture) {
        var outcomes = [];
        verifyAltFiltering();
        outcomes.push('按键 · Alt 和 Alt 组合键不进入游戏输入，Ctrl 保留原行为');
        StorageManager.save(1, JSON.stringify({ fixture: true }));
        setFixturePreferences(71, false, 13);
        setSharedProgress(true, 42);
        $gameSelfSwitches.setValue([1, 1, 'A'], true);

        var base = await capture(fixture, 1, 102, 0);
        outcomes.push('A · 自动检查点早于生成选项');
        await chooseAndVerify(fixture, base, 0, 1, 0, 'confirm');
        outcomes.push('B · 确认 A');

        setFixturePreferences(27, true, 66);
        setSharedProgress(false, 99);
        $gameSelfSwitches.setValue([1, 1, 'A'], false);
        var originalFiles = savedFingerprints();
        assert.ok(originalFiles[0] && originalFiles[1] && originalFiles[2]);

        await restore(fixture, base);
        checkSharedProgress();
        assert.deepStrictEqual(savedFingerprints(), originalFiles);
        var choiceB = await chooseAndVerify(fixture, base, 1, 2, 1, 'confirm');
        outcomes.push('C · 回滚并确认 B');

        await restore(fixture, base);
        await chooseAndVerify(fixture, base, -1, 3, -2, 'cancel');
        outcomes.push('D · 回滚并取消');

        var count = NVCS.listChoices(base.id).length;
        for (var i = 0; i < 6; i++) {
            await restore(fixture, base);
            var visible = i % 2;
            var repeated = await chooseAndVerify(fixture, base, visible, visible + 1, visible, 'confirm');
        }
        assert.strictEqual(NVCS.listChoices(base.id).length, count + 6);
        outcomes.push('E · 连续回滚六次，检查点复用，每次恰好一条选择记录');

        await restore(fixture, base);
        checkSharedProgress();
        $gameSwitches.setValue(sharedSwitch, false);
        $gameVariables.setValue(sharedVariable, 0);
        assert.ok(utakata.CommonSaveManager.load());
        checkSharedProgress();
        setSharedProgress(false, 78);
        checkSharedProgressAfterCommonWrite();
        assert.deepStrictEqual(savedFingerprints(), originalFiles);
        repeated = await chooseAndVerify(fixture, base, 1, 2, 1, 'confirm');
        outcomes.push('G · 原版格式文件指纹不变，共享读写使用分支视图');

        var hidden = await capture(fixture, 2, 102, 0);
        assert.strictEqual(hidden.parentCheckpointId, base.id);
        assert.strictEqual(hidden.parentSelectionId, repeated.id);
        await chooseAndVerify(fixture, hidden, 0, 5, 1, 'confirm');
        await restore(fixture, hidden);
        await chooseAndVerify(fixture, hidden, 0, 5, 1, 'confirm');
        outcomes.push('隐藏选项 · 显示序号 0 对应分支 1');

        var merged = await capture(fixture, 3, 102, 0);
        await chooseAndVerify(fixture, merged, 3, 10, 11, 'confirm');
        await restore(fixture, merged);
        await chooseAndVerify(fixture, merged, 3, 10, 11, 'confirm');
        await restore(fixture, merged);
        await chooseAndVerify(fixture, merged, -1, 11, 8, 'cancel');
        outcomes.push('合并选项 · 跨组确认和取消都进入对应分支');

        var inline = await capture(fixture, 4, 101, 2);
        await chooseAndVerify(fixture, inline, 1, 13, 1, 'confirm');
        await restore(fixture, inline);
        await chooseAndVerify(fixture, inline, 1, 13, 1, 'confirm');
        outcomes.push('内联选项 · 从指令 101 重建');

        var nested = await capture(fixture, 5, 102, 0);
        assert.deepStrictEqual(nested.position.source, { kind: 'common-event', id: 1 });
        assert.strictEqual(nested.position.callStack.length, 2);
        await chooseAndVerify(fixture, nested, 1, 16, 1, 'confirm');
        await restore(fixture, nested);
        await chooseAndVerify(fixture, nested, 1, 16, 1, 'confirm');
        outcomes.push('嵌套公共事件 · 两层解释器调用栈复原');

        var positiveCancel = await capture(fixture, 6, 102, 0);
        await restore(fixture, positiveCancel, queueByHotkey);
        await chooseAndVerify(fixture, positiveCancel, -1, 19, 1, 'cancel');
        await restore(fixture, positiveCancel);
        await chooseAndVerify(fixture, positiveCancel, 1, 19, 1, 'confirm');
        await verifyFastForward(fixture);
        outcomes.push('F7 · 每帧最多十次地图更新，对话自动推进，在待选分支停下');
        outcomes.push('取消映射与热键 · 选项窗口打开时可进入选择器，同一分支区分确认和取消');

        assert.notStrictEqual(choiceB.id, repeated.id);
        assert.deepStrictEqual(savedFingerprints(), originalFiles);
        verifyBoundPreference(outcomes);
        outcomes.push('G · 音量和当前偏好保持，配置绑定的游戏变量恢复');
        fs.writeFileSync(handoffPath, JSON.stringify({
            id: base.id,
            checkpoints: NVCS.listCheckpoints().length,
            choices: NVCS.listChoices(base.id).length,
            originalFiles: originalFiles,
            pid: process.pid
        }));
        return outcomes;
    }

    function checkSharedProgressAfterCommonWrite() {
        $gameSwitches.setValue(sharedSwitch, true);
        $gameVariables.setValue(sharedVariable, 0);
        assert.ok(utakata.CommonSaveManager.load());
        assert.strictEqual($gameSwitches.value(sharedSwitch), false);
        assert.strictEqual($gameVariables.value(sharedVariable), 78);
        assertPreferences();
    }

    async function restart(fixture) {
        assert.strictEqual(fixture.titleReady(), true, 'The restarted game waits at the title screen');
        var handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
        assert.notStrictEqual(process.pid, handoff.pid, 'Restart must use a new renderer process');
        assert.strictEqual(NVCS.listCheckpoints().length, handoff.checkpoints);
        assert.strictEqual(NVCS.listChoices(handoff.id).length, handoff.choices);
        var persisted = NVCS.listCheckpoints().find(function(item) { return item.id === handoff.id; });
        assert.ok(persisted, 'Checkpoint persists across process closure and launch');
        assertPreferences();
        assert.deepStrictEqual(savedFingerprints(), handoff.originalFiles);
        await restore(fixture, persisted);
        checkSharedProgress();
        await chooseAndVerify(fixture, persisted, 1, 2, 1, 'confirm');
        assert.deepStrictEqual(savedFingerprints(), handoff.originalFiles);
        var outcomes = ['F · 新进程在标题画面发现原检查点与选择记录，恢复后正确进入 B'];
        verifyBoundPreference(outcomes);
        return outcomes;
    }

    window.NVCSFixtureVerification = function(fixture, settings) {
        assert.ok(window.NVCS, 'NVCS loaded through the standard plugin list');
        preference = Object.keys(ConfigManager.getCustomParams()).find(function(symbol) {
            return ConfigManager.getCustomParams()[symbol].variable === configVariable;
        });
        assert.ok(preference, 'The synthetic preference binding is active');
        var setChoices = Game_Message.prototype.setChoices;
        Game_Message.prototype.setChoices = function() {
            if (beforeChoices) beforeChoices();
            return setChoices.apply(this, arguments);
        };
        return settings.mode === 'Restart' ? restart(fixture) : verify(fixture);
    };
})();
