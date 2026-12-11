'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');
const { createRuntime, scratch } = require('./runtime.cjs');

function workspace(t, options = {}) {
    const directory = scratch(t, 'checkpoint-');
    return { directory, mv: createRuntime(directory, options) };
}

function list(mv, expression = 'NVCS.listCheckpoints()') {
    return JSON.parse(mv.run('JSON.stringify(' + expression + ')'));
}

function selections(mv, id) {
    return list(mv, 'NVCS.listChoices(' + JSON.stringify(id) + ')');
}

function key(mv, name, properties) {
    return list(mv, 'fixtureKey(' + JSON.stringify(name) + ',' + JSON.stringify(properties || {}) + ')');
}

function checkpointFile(mv, id) {
    return path.join(mv.storage, 'checkpoints', id + '.json');
}

function payload(mv, checkpoint) {
    const record = JSON.parse(fs.readFileSync(checkpointFile(mv, checkpoint.id), 'utf8'));
    const bytes = zlib.gunzipSync(Buffer.from(record.payload, 'base64')).toString('utf8');
    return list(mv, 'JsonEx.parse(' + JSON.stringify(bytes) + ')');
}

function restore(mv, id) {
    const queued = mv.run('NVCS.restore(' + JSON.stringify(id) + ')');
    if (queued) mv.tick();
    return queued;
}

test('A | persists the pre-102 index and no pending choice before invoking the command', t => {
    const { mv } = workspace(t);
    mv.run([
        'var before102 = Game_Interpreter.prototype.command102;',
        'Game_Interpreter.prototype.command102 = function() {',
        '  fixtureSourceTouches = NVCS.listCheckpoints().length;',
        '  return before102.apply(this, arguments);',
        '};'
    ].join('\n'));
    mv.install();
    mv.start('basic');
    mv.tick();
    assert.equal(mv.run('fixtureSourceTouches'), 1);
    assert.equal(mv.state().position, 1);
    assert.equal(mv.state().ready, true);
    const [checkpoint] = list(mv);
    assert.equal(checkpoint.build, '27112487');
    assert.equal(checkpoint.kind, 'choice');
    assert.equal(checkpoint.position.mapId, 1);
    assert.equal(checkpoint.position.eventId, 4);
    assert.equal(checkpoint.position.opcode, 102);
    assert.equal(checkpoint.position.index, 0);
    assert.equal(checkpoint.position.choiceIndex, 0);
    assert.equal(checkpoint.parentCheckpointId, null);
    assert.equal(Object.hasOwn(checkpoint, 'payload'), false);
    const saved = payload(mv, checkpoint);
    assert.equal(saved.contents.map._interpreter._index, 0);
    assert.equal(saved.contents.message._choices.length, 0);
    assert.equal(saved.contents.message._choiceCallback, null);
    assert.ok(saved.contents.system && saved.contents.actors && saved.contents.party && saved.contents.selfSwitches);
});

test('B | uses the original callback and writes the actual branch after confirmation', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [{ id }] = list(mv);
    assert.equal(mv.settle('confirm', 0), 0);
    assert.equal(mv.state().calls, 1);
    const [selection] = selections(mv, id);
    assert.equal(selection.checkpointId, id);
    assert.equal(selection.parentCheckpointId, null);
    assert.equal(selection.branchResult, 0);
    assert.equal(selection.action, 'confirm');
});

test('uses the installed option mapping and distinguishes cancel from confirm at the same index', t => {
    const { mv } = workspace(t);
    mv.install();
    for (const [scenario, action, visibleIndex, expectedResult, expectedExecution] of [
        ['mapped', 'confirm', 0, 1, 1],
        ['mapped', 'confirm', 1, 10, 10],
        ['mapped', 'cancel', 0, 8, -2],
        ['mappedCancel', 'cancel', 0, 1, 1]
    ]) {
        const existing = new Set(list(mv).map(entry => entry.id));
        mv.start(scenario);
        mv.tick();
        const checkpoint = list(mv).find(entry => !existing.has(entry.id));
        assert.equal(mv.settle(action, visibleIndex), expectedExecution);
        const [entry] = selections(mv, checkpoint.id);
        assert.equal(entry.branchResult, expectedResult);
        assert.equal(entry.action, action);
    }
});

test('captures before 101 for inline 102 inside a nested common event', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('message', { nested: true });
    mv.tick();
    const [checkpoint] = list(mv);
    assert.equal(checkpoint.position.opcode, 101);
    assert.equal(checkpoint.position.index, 0);
    assert.equal(checkpoint.position.choiceIndex, 2);
    assert.deepEqual(checkpoint.position.source, { kind: 'common-event', id: 7 });
    assert.equal(checkpoint.position.callStack.length, 2);
    assert.equal(payload(mv, checkpoint).contents.map._interpreter._childInterpreter._index, 0);
    assert.equal(mv.settle('confirm', 1), 1);
});

test('includes the upstream checkpoint and choice in new branch lineage', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('two');
    mv.tick();
    const [first] = list(mv);
    mv.settle('confirm', 0);
    for (let i = 0; i < 5 && !mv.state().ready; i++) mv.tick();
    assert.equal(mv.state().ready, true);
    const second = list(mv).find(entry => entry.id !== first.id);
    const [selection] = selections(mv, first.id);
    assert.equal(second.parentCheckpointId, first.id);
    assert.equal(second.parentSelectionId, selection.id);
    mv.settle('confirm', 1);
    const [last] = selections(mv, second.id);
    assert.equal(last.parentCheckpointId, first.id);
    assert.equal(last.previousSelectionId, selection.id);
});

test('activation parameter leaves the original option behavior with no file output', t => {
    const { mv } = workspace(t);
    mv.run("PluginManager._parameters.nvcs_core = { Enabled: 'false' };");
    mv.install();
    mv.start('basic');
    mv.tick();
    assert.equal(mv.settle('confirm', 1), 1);
    assert.equal(fs.existsSync(mv.storage), false);
});

test('atomic write failure leaves the original callback usable and publishes nothing partial', t => {
    const faulty = Object.create(fs);
    faulty.renameSync = (from, to) => {
        if (to.endsWith('.json') && path.basename(path.dirname(to)) === 'checkpoints') {
            throw new Error('simulated write failure');
        }
        fs.renameSync(from, to);
    };
    const { mv } = workspace(t, { fs: faulty });
    mv.install();
    mv.start('basic');
    mv.tick();
    assert.equal(mv.state().ready, true);
    assert.equal(mv.settle('confirm', 1), 1);
    assert.deepEqual(list(mv), []);
    assert.deepEqual(fs.readdirSync(path.join(mv.storage, 'checkpoints')), []);
});

test('C/D/E | rewinds the interpreter through repeated A, B and cancel without duplicating checkpoints', t => {
    const { mv } = workspace(t);
    mv.run([
        'var originalSetup = Game_Interpreter.prototype.setupChoices;',
        'Game_Interpreter.prototype.setupChoices = function() {',
        '  fixtureSourceTouches++; return originalSetup.apply(this, arguments);',
        '};'
    ].join('\n'));
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    const bytes = fs.readFileSync(checkpointFile(mv, checkpoint.id));
    assert.equal(mv.settle('confirm', 0), 0);
    for (const [action, index, expected] of [
        ['confirm', 1, 1], ['cancel', 0, -2], ['confirm', 0, 0], ['confirm', 1, 1]
    ]) {
        assert.equal(restore(mv, checkpoint.id), true);
        assert.equal(mv.state().ready, true);
        assert.equal(mv.state().callback, true);
        assert.equal(mv.state().position, 1);
        assert.equal(mv.settle(action, index), expected);
    }
    assert.equal(mv.state().calls, 5);
    assert.equal(mv.run('fixtureSourceTouches'), 5);
    assert.equal(list(mv).length, 1);
    assert.equal(selections(mv, checkpoint.id).length, 5);
    assert.deepEqual(fs.readFileSync(checkpointFile(mv, checkpoint.id)), bytes);
});

test('replay regenerates installed mappings and the nested 101 command before running branches', t => {
    const { mv } = workspace(t);
    mv.install();
    for (const [scenario, nested, cases] of [
        ['mapped', true, [['confirm', 0, 1, 1], ['confirm', 1, 10, 10], ['cancel', 0, -2, 8]]],
        ['message', true, [['confirm', 0, 0, 0], ['confirm', 1, 1, 1], ['cancel', 0, -2, -2]]],
        ['mappedCancel', false, [['cancel', 0, 1, 1], ['confirm', 0, 1, 1]]]
    ]) {
        const existing = new Set(list(mv).map(entry => entry.id));
        mv.start(scenario, { nested });
        mv.tick();
        const checkpoint = list(mv).find(entry => !existing.has(entry.id));
        for (const [action, visible, execution, result] of cases) {
            const previous = new Set(selections(mv, checkpoint.id).map(entry => entry.id));
            assert.equal(restore(mv, checkpoint.id), true);
            assert.equal(mv.settle(action, visible), execution);
            const item = selections(mv, checkpoint.id).find(entry => !previous.has(entry.id));
            assert.equal(item.action, action);
            assert.equal(item.branchResult, result);
        }
    }
});

test('F | discovers persistent history and restores from a fresh runtime at the title', t => {
    const { directory, mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    mv.settle('confirm', 0);
    const restarted = createRuntime(directory);
    restarted.install();
    restarted.start('title', { title: true });
    assert.deepEqual(list(restarted), [checkpoint]);
    assert.equal(restore(restarted, checkpoint.id), true);
    assert.equal(restarted.settle('confirm', 1), 1);
    assert.equal(selections(restarted, checkpoint.id).length, 2);
});

test('G | restores shared progress, configuration projection and map state without changing original files', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.run([
        '$gameSwitches.setValue(1, true); $gameVariables.setValue(2, 11);',
        'utakata.CommonSaveManager.save(); StorageManager.backupCommonSave();',
        '$gameSwitches.setValue(1, false); $gameVariables.setValue(2, 12);',
        'ConfigManager.fixturePref = 17; ConfigManager.exportCustomParams(); ConfigManager.bgmVolume = 30;',
        '$gameScreen.setZoom(2, 3, 2); $gameSelfSwitches.setValue([1,4,"A"], true);',
        '$gamePlayer._x = 9; $gameTemp._commonEventId = 6;',
        '$gameScreen.showPicture(1, "Synthetic", 0, 0, 0, 100, 100, 255, 0);',
        'AudioManager._currentBgm = { name:"Synthetic", volume:45, pitch:100, pan:0 };'
    ].join('\n'));
    mv.tick();
    const [checkpoint] = list(mv);
    mv.settle('confirm', 0);

    mv.run([
        '$gameVariables.setValue(2, 41); utakata.CommonSaveManager.save();',
        'ConfigManager.fixturePref = 99; ConfigManager.exportCustomParams(); ConfigManager.bgmVolume = 61;',
        'StorageManager.save(-1, JSON.stringify({ bgmVolume:61, fixturePref:99 }));',
        'StorageManager.save(1, JSON.stringify({ baseline: 2 }));',
        '$gameScreen.setZoom(0, 0, 1); $gameTemp._commonEventId = 0;',
        '$gameSelfSwitches.setValue([1,4,"A"], false); $gamePlayer._x = 21;',
        '$gameScreen.erasePicture(1);',
        'var ordinaryLoads = 0, oldLoadGame = DataManager.loadGame;',
        'DataManager.loadGame = function() { ordinaryLoads++; return oldLoadGame.apply(this, arguments); };'
    ].join('\n'));
    const ordinaryFiles = [mv.shared(), mv.config(), mv.run('StorageManager.localFilePath(1)')];
    const baselines = ordinaryFiles.map(file => fs.readFileSync(file));
    assert.equal(restore(mv, checkpoint.id), true);
    const inspect = '(function(){ return [$gameSwitches.value(1),$gameVariables.value(2),$gameVariables.value(3),' +
        '$gamePlayer.x,$gameTemp._commonEventId,$gameSelfSwitches.value([1,4,"A"]),$gameScreen.zoomScale(),' +
        '!!$gameScreen.picture(1),ConfigManager.fixturePref,ConfigManager.bgmVolume,ordinaryLoads,' +
        'AudioManager._currentBgm.name]; })()';
    assert.deepEqual(list(mv, inspect), [false, 12, 17, 9, 6, true, 2, true, 99, 61, 0, 'Synthetic']);
    assert.equal(mv.run('StorageManager.existsCommonSave(true)'), true);
    mv.run('utakata.CommonSaveManager.load();');
    assert.deepEqual(list(mv, '[$gameSwitches.value(1),$gameVariables.value(2)]'), [true, 11]);
    mv.run('$gameVariables.setValue(2, 66); utakata.CommonSaveManager.save(); utakata.CommonSaveManager.load();');
    assert.equal(mv.run('$gameVariables.value(2)'), 66);
    assert.deepEqual(ordinaryFiles.map(file => fs.readFileSync(file)), baselines);
    assert.equal(mv.settle('confirm', 1), 1);
    assert.equal(mv.run('ConfigManager.fixturePref'), 99);
    mv.run('$gameVariables.setValue(3, 25);');
    mv.tick();
    assert.equal(mv.run('ConfigManager.fixturePref'), 25);
});

test('ignores crash remnants and rejects a corrupt checkpoint while leaving the live choice intact', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    const snapshot = checkpointFile(mv, checkpoint.id);
    fs.writeFileSync(snapshot + '.interrupted.tmp', '{}');
    fs.writeFileSync(path.join(path.dirname(snapshot), '0'.repeat(32) + '.json'), '{');
    assert.deepEqual(list(mv), [checkpoint]);
    const damaged = JSON.parse(fs.readFileSync(snapshot, 'utf8'));
    damaged.sha256 = '0'.repeat(64);
    fs.writeFileSync(snapshot, JSON.stringify(damaged));
    assert.equal(restore(mv, checkpoint.id), false);
    assert.equal(restore(mv, '../../save/file1'), false);
    assert.equal(mv.settle('confirm', 1), 1);
});

test('Caps Lock + Shift + F6 lists anonymous metadata and restores a recorded ID', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    mv.settle('confirm', 0);
    mv.run('nextPrompt = "1";');
    key(mv, 'keydown', { keyCode: 20 });
    assert.deepEqual(key(mv, 'keydown', { keyCode: 117, shiftKey: true }), {
        defaultPrevented: true, stopped: true
    });
    assert.match(mv.run('promptArguments[0]'), /[0-9a-f]{8}/);
    assert.doesNotMatch(mv.run('promptArguments[0]'), /Synthetic|A if/);
    mv.tick();
    assert.equal(mv.state().ready, true);
    assert.equal(mv.settle('confirm', 1), 1);
});

test('the shortcut needs a fresh held Caps Lock and leaves the old Ctrl shortcut alone', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const f6 = { code: 'F6', shiftKey: true };
    assert.equal(key(mv, 'keydown', { keyCode: 117, ctrlKey: true, shiftKey: true }).stopped, false);
    key(mv, 'keydown', { code: 'CapsLock' });
    key(mv, 'keyup', { code: 'CapsLock' });
    assert.equal(key(mv, 'keydown', f6).stopped, false);
    key(mv, 'keydown', { code: 'CapsLock' });
    key(mv, 'blur');
    assert.equal(key(mv, 'keydown', f6).stopped, false);
    assert.equal(mv.run('promptArguments.length'), 0);

    key(mv, 'keydown', { code: 'CapsLock' });
    key(mv, 'keydown', { ...f6, repeat: true });
    assert.equal(mv.run('promptArguments.length'), 0);
    key(mv, 'keydown', f6);
    assert.equal(mv.run('promptArguments.length'), 1);
    assert.equal(key(mv, 'keydown', f6).stopped, false);
});

test('blocks game Alt input and leaves Ctrl and native key defaults intact', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    assert.equal(mv.run('Input.keyMapper[18]'), undefined);
    assert.equal(mv.run('Input.keyMapper[17]'), 'control');
    const altKeys = [{ keyCode: 18, code: 'AltLeft' }, { code: 'AltRight' }, { key: 'AltGraph' }];
    for (const alt of altKeys) {
        for (const type of ['keydown', 'keyup']) {
            assert.deepEqual(key(mv, type, alt), { defaultPrevented: false, stopped: true });
        }
    }
    const modified = { code: 'Enter', altKey: true };
    assert.deepEqual(key(mv, 'keydown', modified), { defaultPrevented: false, stopped: true });
    assert.deepEqual(key(mv, 'keyup', modified), { defaultPrevented: false, stopped: false });
    assert.deepEqual(key(mv, 'keydown', { keyCode: 17, ctrlKey: true }), {
        defaultPrevented: false, stopped: false
    });
});

test('F7 advances map-event time ten ticks per frame and toggles back to the original speed', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    assert.deepEqual(key(mv, 'keydown', { code: 'F7' }), { defaultPrevented: true, stopped: true });
    assert.equal(mv.run('SceneManager._scene.updateMainMultiply(); fixtureMapTicks'), 10);
    key(mv, 'keydown', { keyCode: 118, repeat: true });
    assert.equal(mv.run('SceneManager._scene.updateMainMultiply(); fixtureMapTicks'), 20);
    key(mv, 'keydown', { keyCode: 118 });
    assert.equal(mv.run('SceneManager._scene.updateMainMultiply(); fixtureMapTicks'), 21);
    assert.equal(mv.run('SceneManager._scene.nativeFastForward = true; SceneManager._scene.updateMainMultiply(); fixtureMapTicks'), 23);
});

test('F7 advances inline text up to the choice and preserves the checkpoint for a manual branch', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('message', { nested: true });
    mv.run('var map = SceneManager._scene; map._messageWindow = new Window_Message(); map.tickInterpreter = true;');
    key(mv, 'keydown', { code: 'F7' });
    assert.equal(mv.run('map.updateMainMultiply(); fixtureMapTicks'), 1);
    assert.equal(mv.state().ready, true);
    const [checkpoint] = list(mv);
    assert.equal(checkpoint.position.opcode, 101);
    assert.equal(selections(mv, checkpoint.id).length, 0);
    assert.equal(mv.run('map._messageWindow.isTriggered()'), true);
    assert.equal(mv.run('map._messageWindow._waitCount = 38; map._messageWindow.updateWait()'), false);
    assert.equal(mv.run('map._messageWindow.startInput()'), true);
    assert.equal(mv.run('map._messageWindow.isTriggered()'), false);
    assert.equal(mv.run('map._messageWindow._choiceWindow.active'), true);
    key(mv, 'keydown', { code: 'F7' });
    assert.equal(mv.run('map._messageWindow.isTriggered()'), false);
    assert.equal(mv.settle('confirm', 1), 1);
    assert.equal(restore(mv, checkpoint.id), true);
    assert.equal(mv.settle('confirm', 0), 0);
});

test('F7 suspends accelerated ticks during transfers or video and stops at other manual input', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.run('var map = SceneManager._scene; map._messageWindow = new Window_Message();');
    key(mv, 'keydown', { keyCode: 118 });
    assert.equal(mv.run('map._messageWindow.isTriggered()'), true);
    assert.equal(mv.run('$gamePlayer.reserveTransfer(1,0,0,2,0); map.updateMainMultiply(); fixtureMapTicks'), 1);
    assert.equal(mv.run('$gamePlayer.clearTransferInfo(); Graphics.isVideoPlaying = () => true; map.updateMainMultiply(); fixtureMapTicks'), 2);
    assert.equal(mv.run('Graphics.isVideoPlaying = () => false; $gameMessage.setNumberInput(1,2); map.updateMainMultiply(); fixtureMapTicks'), 3);
    assert.equal(mv.run('map._messageWindow.startInput(); map._messageWindow._numberWindow.active'), true);
    mv.run('$gameMessage.clear(); map._messageWindow._numberWindow.active = false;');
    assert.equal(mv.run('map.updateMainMultiply(); fixtureMapTicks'), 4);
});

test('F7 can stop fast-forward during a map transition', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    key(mv, 'keydown', { keyCode: 118 });
    mv.run('SceneManager.goto(Scene_Map);');
    key(mv, 'keydown', { keyCode: 118 });
    assert.equal(mv.run('SceneManager._nextScene = null; SceneManager._scene.updateMainMultiply(); fixtureMapTicks'), 1);
});

test('malformed metadata is skipped without blocking valid history in the picker', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    const malformed = { ...checkpoint, id: '3'.repeat(32), position: null };
    fs.writeFileSync(checkpointFile(mv, malformed.id), JSON.stringify({ metadata: malformed }));
    assert.deepEqual(list(mv), [checkpoint]);
});

test('refuses a valid snapshot envelope with a mismatched opcode and invalid index metadata', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    const file = checkpointFile(mv, checkpoint.id);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved.metadata.position.opcode = 101;
    saved.metadata.position.choiceIndex = -1;
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.equal(restore(mv, checkpoint.id), false);
    assert.equal(mv.settle('confirm', 1), 1);
});

test('an extractor exception preserves the current engine objects and pending callback', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    assert.equal(mv.settle('confirm', 0), 0);

    mv.start('mapped');
    mv.run('$gameVariables.setValue(9, 72); $gameSelfSwitches.setValue([1,4,"A"], true); $gameScreen.setZoom(2, 3, 4);');
    mv.tick();
    mv.run('DataManager.extractSaveContents = function() { throw new Error("synthetic extract failure"); };');
    assert.equal(restore(mv, checkpoint.id), true);
    assert.equal(mv.state().ready, true);
    assert.deepEqual(mv.state().mapped, [1, 10]);
    assert.equal(mv.state().zoom, 4);
    assert.equal(mv.run('$gameVariables.value(9)'), 72);
    assert.equal(mv.run('$gameSelfSwitches.value([1,4,"A"])'), true);
    assert.equal(mv.settle('confirm', 1), 10);
});

test('a failed restore from a cold title stays at the title', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.tick();
    const [checkpoint] = list(mv);
    mv.start('title', { title: true });
    mv.run('DataManager.extractSaveContents = function() { throw new Error("synthetic extract failure"); };');
    assert.equal(restore(mv, checkpoint.id), false);
    assert.equal(mv.run('SceneManager._scene instanceof Scene_Title'), true);
    assert.equal(mv.run('$gamePlayer.isTransferring()'), true);
});

test('a missing ordinary slot cannot import unrelated shared values into an existing replay', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.run('$gameVariables.setValue(2, 12); utakata.CommonSaveManager.save();');
    mv.tick();
    const [checkpoint] = list(mv);
    mv.settle('confirm', 0);
    mv.run('$gameVariables.setValue(2, 41); utakata.CommonSaveManager.save();');
    assert.equal(restore(mv, checkpoint.id), true);
    assert.equal(mv.run('$gameVariables.value(2)'), 12);
    assert.equal(Boolean(mv.run('DataManager.loadGame(99)')), false);
    assert.equal(mv.run('$gameVariables.value(2)'), 12);
    assert.equal(mv.settle('confirm', 1), 1);
});

test('an all-hidden MPP group leaves no playable checkpoint in history', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('hidden');
    mv.tick();
    assert.equal(mv.state().ready, false);
    assert.deepEqual(list(mv), []);
});

test('root interpreter reuse retains the next event source after replaying a reserved common event', t => {
    const { mv } = workspace(t);
    mv.install();
    mv.start('basic');
    mv.run('$dataCommonEvents[7] = { list: fixtureList("basic") }; ' +
        '$gameMap._interpreter.setup($dataCommonEvents[7].list, 0);');
    mv.tick();
    const [checkpoint] = list(mv);
    assert.deepEqual(checkpoint.position.source, { kind: 'common-event', id: 7 });
    assert.equal(restore(mv, checkpoint.id), true);
    assert.equal(mv.settle('confirm', 0), 0);
    mv.run('$gameMap._interpreter.setup(fixtureList("basic"), 8);');
    mv.tick();
    const next = list(mv).find(entry => entry.id !== checkpoint.id);
    assert.deepEqual(next.position.source, { kind: 'map-event', id: 8 });
});

test('replays a checkpoint owned by a parallel map or common-event interpreter', t => {
    const { mv } = workspace(t);
    mv.install();
    for (const [kind, ownerExpression, constructor] of [
        ['parallel-event', '$gameMap._events[9]', 'Game_Event'],
        ['parallel-common', '$gameMap._commonEvents[0]', 'Game_CommonEvent']
    ]) {
        const existing = new Set(list(mv).map(entry => entry.id));
        mv.start('basic');
        mv.run([
            '$gameMap._interpreter.clear();',
            ownerExpression + ' = Object.create(' + constructor + '.prototype);',
            ownerExpression + '._commonEventId = 9;',
            ownerExpression + '._interpreter = new Game_Interpreter();',
            ownerExpression + '._interpreter.setup(fixtureList("basic"), 9);',
            ownerExpression + '._interpreter.update();'
        ].join('\n'));
        const checkpoint = list(mv).find(entry => !existing.has(entry.id));
        assert.equal(checkpoint.position.owner.kind, kind);
        assert.equal(checkpoint.position.owner.id, 9);
        assert.equal(restore(mv, checkpoint.id), true);
        assert.equal(mv.state().ready, true);
        mv.settle('confirm', 1);
        mv.run(ownerExpression + '._interpreter.update();');
        assert.deepEqual(mv.state().branches, [1]);
        assert.equal(selections(mv, checkpoint.id)[0].branchResult, 1);
    }
});
