'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const install = process.env.NVCS_GAME_DIR ||
    'F:\\SteamLibrary\\steamapps\\common\\SEVEN DAYS Strange Locked-Room Life';
const plugin = path.join(__dirname, '..', 'src', 'NVCS_Core.js');
const engineFile = name => fs.readFileSync(path.join(install, 'www', 'js', name + '.js'), 'utf8');

function segment(source, start, end) {
    const begin = source.indexOf(start);
    const stop = source.indexOf(end, begin + start.length);
    if (begin < 0 || stop <= begin) throw new Error('Missing engine boundaries: ' + start);
    return source.slice(begin, stop);
}

function method(source, name) {
    const lines = source.split(/\r?\n/);
    const assignment = new RegExp('^\\s*' + name.replace(/\./g, '\\.') + '\\s*=\\s*function\\b');
    const begin = lines.findIndex(line => assignment.test(line));
    if (begin < 0) throw new Error('Missing engine method: ' + name);
    const indent = lines[begin].match(/^\s*/)[0];
    const end = lines.findIndex((line, index) => index > begin && line === indent + '};');
    if (end < 0) throw new Error('Incomplete engine method: ' + name);
    return lines.slice(begin, end + 1).join('\n');
}

function createRuntime(directory, options = {}) {
    const www = path.join(directory, 'www');
    fs.mkdirSync(www, { recursive: true });
    const files = options.fs || fs;
    const environment = Object.create(null);
    const localModules = { fs: files, path, zlib: require('node:zlib'), crypto: require('node:crypto') };
    const context = vm.createContext(Object.assign(environment, {
        console: { log() {}, warn() {}, error() {} },
        require(name) {
            if (!Object.prototype.hasOwnProperty.call(localModules, name)) {
                throw new Error('Unexpected fixture module: ' + name);
            }
            return localModules[name];
        },
        Buffer,
        process: { mainModule: { filename: path.join(www, 'index.html') }, pid: process.pid },
        keyboardListeners: {},
        promptArguments: [],
        nextPrompt: null,
        nextAlert: null
    }));
    const run = (source, name = 'fixture') => vm.runInContext(source, context, { filename: name, timeout: 3000 });
    const objects = engineFile('rpg_objects');
    const managers = engineFile('rpg_managers');
    const core = engineFile('rpg_core');
    const windows = engineFile('rpg_windows');
    const scenes = engineFile('rpg_scenes');

    run(String.raw`
        this.window = this;
        window.addEventListener = (name, listener) => {
            if (!keyboardListeners[name]) keyboardListeners[name] = [];
            keyboardListeners[name].push(listener);
        };
        function fixtureKey(name, properties) {
            var event = Object.assign({
                defaultPrevented: false, stopped: false,
                preventDefault() { this.defaultPrevented = true; },
                stopImmediatePropagation() { this.stopped = true; }
            }, properties);
            for (const listener of keyboardListeners[name] || []) {
                listener(event);
                if (event.stopped) break;
            }
            return { defaultPrevented: event.defaultPrevented, stopped: event.stopped };
        }
        var Input = { keyMapper: { 13: 'ok', 17: 'control', 18: 'control' }, clear() {}, isRepeated() { return false; } };
        var TouchInput = { clear() {}, isRepeated() { return false; } };
        window.prompt = function(message) { promptArguments.push(message); return nextPrompt; };
        window.alert = function(message) { nextAlert = message; };
        function Window_ChoiceList() {}
        function Window_Message() {
            function subWindow() { return { active: false, start() { this.active = true; } }; }
            this._choiceWindow = subWindow();
            this._numberWindow = subWindow();
            this._itemWindow = subWindow();
            this._waitCount = 0;
        }
        function Scene_Map() {}
        var fixtureMapTicks = 0;
        Scene_Map.prototype.updateMain = function() {
            fixtureMapTicks++;
            if (this.tickInterpreter) fixtureTick();
        };
        Scene_Map.prototype.isFastForward = function() { return !!this.nativeFastForward; };
        function Scene_Title() {}
        Scene_Map.prototype.stop = Scene_Title.prototype.stop = function() { this.stopped = true; };
        Scene_Map.prototype.detachReservation = Scene_Title.prototype.detachReservation = function() {};
        Scene_Map.prototype.attachReservation = function() {};
        Scene_Map.prototype.isBusy = Scene_Title.prototype.isBusy = function() { return false; };
        Scene_Map.prototype.terminate = function() { $gameScreen.clearZoom(); };
        Scene_Title.prototype.terminate = function() {};
        Scene_Map.prototype.create = function() { this.loadedMap = $gameMap.mapId(); };
        Scene_Map.prototype.start = function() {};
        function Scene_Gameover() {}
        var SceneManager = {
            _scene: new Scene_Map(), _nextScene: null, _sceneStarted: true, _exiting: false,
            onSceneCreate() {}, terminate() {}
        };
        var Graphics = { frameCount: 0, isVideoPlaying() { return false; } };
        var ImageManager = {
            isObjectCharacter() { return false; }, isReady() { return true; }, requestFace() {}
        };
        var AudioManager = {
            _currentBgm: null, _currentBgs: null,
            _bgmVolume: 100,
            set bgmVolume(value) { this._bgmVolume = value; },
            makeEmptyAudioObject() { return { name: '', volume: 0, pitch: 100, pan: 0 }; },
            stopAll() { this._currentBgm = null; this._currentBgs = null; },
            playBgm(item) { this._currentBgm = item; }, playBgs(item) { this._currentBgs = item; }
        };
        function PluginManager() {}
        PluginManager._parameters = {};
        PluginManager.parameters = function(name) { return this._parameters[name.toLowerCase()] || {}; };
        const MathExt = { mod: (a, n) => (a % n + n) % n };
        const param_MaxPageRow = 6, param_ChoiceHelpCommands = [], param_DisabledPosition = '';
    `);
    run(core.slice(0, core.indexOf('function Utils()')));
    run('var Utils = {isOptionValid(){return false;},isNwjs(){return true;}};');
    for (const key of ['RPGMAKER_NAME', 'RPGMAKER_VERSION']) {
        run(core.match(new RegExp('Utils\\.' + key + '\\s*=\\s*[^;]+;'))[0]);
    }
    run(segment(core, 'function JsonEx()', 'function Decrypter()'), 'MV JsonEx');
    run(engineFile('libs/lz-string'), 'MV LZString');
    run(managers.slice(0, managers.indexOf('function ImageManager()')), 'MV DataManager and StorageManager');
    run(objects, 'MV Game_Interpreter');
    for (const name of ['goto', 'changeScene', 'isSceneChanging', 'isCurrentSceneBusy', 'isCurrentSceneStarted', 'isNextScene']) {
        run(method(managers, 'SceneManager.' + name));
    }
    run(method(scenes, 'Scene_Map.prototype.updateMainMultiply'));
    for (const name of ['isTriggered', 'updateWait', 'isAnySubWindowActive', 'startInput']) {
        run(method(windows, 'Window_Message.prototype.' + name));
    }
    for (const name of ['saveBgm', 'saveBgs']) run(method(managers, 'AudioManager.' + name));
    for (const name of ['callOkHandler', 'callCancelHandler']) {
        run(method(windows, 'Window_ChoiceList.prototype.' + name));
    }

    const choices = engineFile('plugins/MPP_ChoiceEX');
    run(segment(choices, '    const _Game_Message_clear', '    const _Game_Interpreter_pluginCommand'),
        'MPP_ChoiceEX interpreter and message hooks');
    for (const handler of ['callOkHandler', 'callCancelHandler']) {
        const name = 'Window_ChoiceList.prototype.' + handler;
        run('const _Window_ChoiceList_' + handler + ' = ' + name + ';\n' + method(choices, name), 'MPP_ChoiceEX window hooks');
    }
    run(engineFile('plugins/BugFixLoadErrorChoiceSetup'), 'BugFixLoadErrorChoiceSetup');

    const common = engineFile('plugins/UTA_CommonSave');
    const autoParam = common.match(/\.isAuto\s*=\s*function\(\)\s*{\s*return String\(this\.parameters\["([^"]+)"\]\)/)[1];
    const commonParameters = { 'Target Switches': '1', 'Target Variables': '2', [autoParam]: 'true' };
    run('PluginManager._parameters.uta_commonsave = ' + JSON.stringify(commonParameters));
    run(common, 'UTA_CommonSave');
    const config = engineFile('plugins/CustomizeConfigItem');
    run(String.raw`
        ConfigManager._symbolBoolean = '_bool';
        ConfigManager.fixturePref = 5;
        ConfigManager.getCustomParams = () => ({ fixturePref: { variable: 3, min: 0, max: 100 } });
        const iterate = (object, handler) => Object.keys(object).forEach(key => handler(key, object[key]));
        const _DataManager_loadGameWithoutRescue = DataManager.loadGameWithoutRescue;
        const _Game_Map_refresh = Game_Map.prototype.refresh;
    `);
    run(method(config, 'ConfigManager.exportCustomParams'), 'CustomizeConfigItem config projection');
    run(method(config, 'ConfigManager.importCustomParams'), 'CustomizeConfigItem import');
    run(method(config, 'Game_Map.prototype.refresh'), 'CustomizeConfigItem map refresh hook');
    run(method(config, 'DataManager.loadGameWithoutRescue'), 'CustomizeConfigItem ordinary load hook');
    run(engineFileFixture(), 'synthetic MV event lists');

    function start(scenario, options = {}) {
        return run('fixtureStart(' + JSON.stringify(scenario) + ',' + JSON.stringify(options) + ')');
    }

    return {
        context,
        run,
        start,
        state: () => JSON.parse(run('JSON.stringify(fixtureState())')),
        tick: () => run('fixtureTick()'),
        settle: (action, index = 0) => run('fixtureSettle(' + JSON.stringify(action) + ',' + index + ')'),
        install: () => run(fs.readFileSync(plugin, 'utf8'), 'NVCS_Core.js'),
        storage: path.join(www, 'NVCS'),
        shared: () => run('StorageManager.localFilePathCommonSave(false)'),
        config: () => run('StorageManager.localFilePath(-1)')
    };
}

function engineFileFixture() {
    return fs.readFileSync(path.join(__dirname, 'synthetic.js'), 'utf8');
}

function scratch(t, prefix) {
    const base = path.resolve(__dirname, '..', '.sandbox', 'vm');
    fs.mkdirSync(base, { recursive: true });
    const directory = fs.mkdtempSync(path.join(base, prefix));
    t.after(() => {
        if (path.dirname(directory) !== base) throw new Error('Unexpected test directory');
        fs.rmSync(directory, { recursive: true, force: true });
    });
    return directory;
}

module.exports = { createRuntime, scratch };
