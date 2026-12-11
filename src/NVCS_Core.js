/*:
 * @plugindesc NVCS v0.1 - Auto Branch Checkpoint (MV 1.6.1 / NW.js)
 * @author NVCS contributors
 *
 * @param Enabled
 * @type boolean
 * @default true
 *
 * @help
 * Place NVCS_Core last in the enabled plugin list.
 * Checkpoints and choice records use www/NVCS.
 * Hold Caps Lock and Shift, then press F6 to select a checkpoint.
 * Press F7 to advance map events at up to 10x until the next choice.
 * Press F7 again to stop. Manual input prompts also stop fast-forward.
 * Alt is ignored by the game while NVCS is enabled.
 */
(function() {
    'use strict';

    var parameters = PluginManager.parameters('NVCS_Core');
    if (window.NVCS || String(parameters.Enabled).toLowerCase() === 'false') return;
    if (!Utils.isNwjs() || Utils.RPGMAKER_NAME !== 'MV' || Utils.RPGMAKER_VERSION !== '1.6.1') return;

    var fs = require('fs');
    var path = require('path');
    var crypto = require('crypto');
    var zlib = require('zlib');
    var build = '27112487';
    var format = 1;
    var idPattern = /^[0-9a-f]{32}$/;
    var www = path.dirname(StorageManager.localFileDirectoryPath());
    var root = path.join(www, 'NVCS');
    var directories = {
        checkpoints: path.join(root, 'checkpoints'),
        choices: path.join(root, 'metadata', 'choices')
    };
    var head = null;
    var activeChoice = null;
    var windowAction = null;
    var forwardToChoice = false;
    var queuedRestore = null;
    var replay = null;
    var commonView = null;
    var preferenceFence = [];
    var commonMethods = {
        loadCommonSave: function(backup) { return commonView[backup ? 'backup' : 'current']; },
        existsCommonSave: function(backup) { return commonView[backup ? 'backup' : 'current'] !== null; },
        saveCommonSave: function(data) { commonView.current = data; },
        removeCommonSave: function(backup) { commonView[backup ? 'backup' : 'current'] = null; },
        backupCommonSave: function() {
            if (commonView.current !== null) commonView.backup = commonView.current;
        },
        restoreBackupCommonSave: function() {
            if (commonView.backup) commonView.current = commonView.backup;
        }
    };
    var hasCommonStorage = Object.keys(commonMethods).every(function(name) {
        return typeof StorageManager[name] === 'function';
    });
    var restoredSources = new WeakMap();

    function warn(code, entry) {
        var position = entry && entry.position;
        console.warn('[NVCS] ' + code, position ? {
            id: entry.id,
            mapId: position.mapId,
            eventId: position.eventId,
            index: position.index
        } : {});
    }

    function matchesInstallation() {
        var manifest = path.resolve(www, '..', '..', '..', 'appmanifest_4996610.acf');
        if (!fs.existsSync(manifest)) return true;
        try {
            var match = /"buildid"\s+"(\d+)"/.exec(fs.readFileSync(manifest, 'utf8'));
            return !!match && match[1] === build;
        } catch (error) {
            return false;
        }
    }

    if (!matchesInstallation()) {
        warn('unsupported-build');
        return;
    }

    function createId() {
        return crypto.randomBytes(16).toString('hex');
    }

    function checksum(buffer) {
        return crypto.createHash('sha256').update(buffer).digest('hex');
    }

    function ensureDirectory(directory) {
        if (directory !== root) ensureDirectory(path.dirname(directory));
        try {
            fs.mkdirSync(directory);
        } catch (error) {
            if (error.code !== 'EEXIST' || !fs.lstatSync(directory).isDirectory()) throw error;
        }
    }

    function writeRecord(directory, id, record) {
        ensureDirectory(directory);
        var destination = path.join(directory, id + '.json');
        var temporary = path.join(directory, id + '.' + createId() + '.tmp');
        var descriptor = fs.openSync(temporary, 'wx');
        try {
            try {
                fs.writeFileSync(descriptor, JSON.stringify(record), 'utf8');
                fs.fsyncSync(descriptor);
            } finally {
                fs.closeSync(descriptor);
            }
            if (fs.existsSync(destination)) throw new Error('NVCS record already exists');
            fs.renameSync(temporary, destination);
        } catch (error) {
            try { fs.unlinkSync(temporary); } catch (cleanupError) { /* Interrupted temp files are ignored. */ }
            throw error;
        }
    }

    function readRecords(directory, getMetadata) {
        var files;
        try {
            files = fs.readdirSync(directory);
        } catch (error) {
            if (error.code !== 'ENOENT') warn('read-directory');
            return [];
        }
        return files.reduce(function(result, name) {
            var id = name.slice(0, -5);
            if (name.slice(-5) !== '.json' || !idPattern.test(id)) return result;
            try {
                var data = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
                var entry = getMetadata(data);
                if (entry && entry.id === id && entry.build === build && entry.format === format &&
                    Number.isFinite(entry.timestamp) && validPosition(entry.position)) {
                    result.push(entry);
                }
            } catch (error) {
                warn('invalid-record');
            }
            return result;
        }, []).sort(function(a, b) {
            return b.timestamp - a.timestamp || a.id.localeCompare(b.id);
        });
    }

    function listCheckpoints() {
        return readRecords(directories.checkpoints, function(data) {
            return data.metadata && data.metadata.kind === 'choice' ? data.metadata : null;
        });
    }

    function listChoices(id) {
        if (typeof id !== 'string' || !idPattern.test(id)) return [];
        return readRecords(directories.choices, function(data) {
            return data.checkpointId === id ? data : null;
        });
    }

    function validPosition(position) {
        return position && Number.isInteger(position.mapId) && Number.isInteger(position.eventId) &&
            Number.isInteger(position.index) && Number.isInteger(position.choiceIndex) && position.index >= 0 &&
            ((position.opcode === 102 && position.choiceIndex === position.index) ||
                (position.opcode === 101 && position.choiceIndex > position.index));
    }

    // JsonEx decorates its input. Work on a detached graph so failing saves leave game objects intact.
    function copySaveGraph(value, copies) {
        if (value === null || typeof value !== 'object') return value;
        if (copies.has(value)) return copies.get(value);
        if (value instanceof Date) return new Date(value.getTime());
        var copy = Array.isArray(value) ? new Array(value.length) : Object.create(Object.getPrototypeOf(value));
        copies.set(value, copy);
        Object.keys(value).forEach(function(key) {
            var property = Object.getOwnPropertyDescriptor(value, key);
            if (!Object.prototype.hasOwnProperty.call(property, 'value')) throw new Error('Non-data save property');
            if (typeof property.value === 'function') return;
            Object.defineProperty(copy, key, {
                value: copySaveGraph(property.value, copies),
                writable: true,
                enumerable: true,
                configurable: true
            });
        });
        return copy;
    }

    function ownerChain(rootInterpreter, interpreter) {
        var chain = [];
        for (var frame = rootInterpreter; frame; frame = frame._childInterpreter) {
            chain.push(frame);
            if (frame === interpreter) return chain;
        }
        return null;
    }

    function findOwner(map, interpreter) {
        var chain = ownerChain(map._interpreter, interpreter);
        if (chain) return { kind: 'map', id: 0, chain: chain };
        var events = map._events || [];
        for (var i = 0; i < events.length; i++) {
            if (events[i]) {
                chain = ownerChain(events[i]._interpreter, interpreter);
                if (chain) return { kind: 'parallel-event', id: i, chain: chain };
            }
        }
        var common = map._commonEvents || [];
        for (var j = 0; j < common.length; j++) {
            chain = ownerChain(common[j]._interpreter, interpreter);
            if (chain) return { kind: 'parallel-common', id: common[j]._commonEventId, chain: chain };
        }
        return null;
    }

    function commonEventId(owner, frame, depth) {
        if (depth > 0) {
            var parent = owner.chain[depth - 1];
            var call = parent._list[parent._index - 1];
            if (call && call.code === 117) return call.parameters[0];
        } else if (owner.kind === 'parallel-common') {
            return owner.id;
        }
        var restored = restoredSources.get(frame);
        if (restored && restored.list === frame._list) return restored.commonId;
        var events = $dataCommonEvents || [];
        var search = events.findIndex(function(event) { return event && event.list === frame._list; });
        return search > 0 ? search : 0;
    }

    function eventPosition(owner, interpreter, opcode, choiceIndex) {
        var frames = owner.chain.map(function(frame, depth) {
            return { index: frame._index, eventId: frame.eventId(), commonEventId: commonEventId(owner, frame, depth) };
        });
        var last = frames[frames.length - 1];
        var source = last.commonEventId ? { kind: 'common-event', id: last.commonEventId } : {
            kind: last.eventId ? 'map-event' : 'map-interpreter',
            id: last.eventId
        };
        return {
            mapId: $gameMap.mapId(),
            eventId: last.eventId,
            source: source,
            index: interpreter._index,
            choiceIndex: choiceIndex,
            opcode: opcode,
            owner: { kind: owner.kind, id: owner.id, depth: frames.length - 1 },
            callStack: frames
        };
    }

    function makeSnapshot() {
        var contents = DataManager.makeSaveContents();
        contents.message = $gameMessage;
        var snapshot = copySaveGraph({
            contents: contents,
            temp: $gameTemp,
            troop: $gameTroop,
            common: takeCommonView()
        }, new WeakMap());
        var system = snapshot.contents.system;
        system._versionId = $dataSystem.versionId;
        system._framesOnSave = Graphics.frameCount;
        system._bgmOnSave = AudioManager.saveBgm();
        system._bgsOnSave = AudioManager.saveBgs();
        return snapshot;
    }

    function takeCommonView() {
        if (!hasCommonStorage) return null;
        return { current: readCommon(false), backup: readCommon(true) };
    }

    function readCommon(backup) {
        if (!StorageManager.existsCommonSave(backup)) return null;
        var data = StorageManager.loadCommonSave(backup);
        if (typeof data !== 'string' || !data) throw new Error('Unable to read shared progress');
        return data;
    }

    function createCheckpoint(position) {
        var entry = {
            format: format,
            id: createId(),
            build: build,
            dataVersion: $dataSystem.versionId,
            kind: 'choice',
            timestamp: Date.now(),
            position: position,
            parentCheckpointId: head ? head.checkpointId : null,
            parentSelectionId: head ? head.selectionId : null
        };
        try {
            var bytes = zlib.gzipSync(Buffer.from(JsonEx.stringify(makeSnapshot()), 'utf8'));
            writeRecord(directories.checkpoints, entry.id, {
                metadata: entry,
                sha256: checksum(bytes),
                payload: bytes.toString('base64')
            });
            return entry;
        } catch (error) {
            warn('checkpoint-write', entry);
            return null;
        }
    }

    function choicePosition(interpreter, opcode) {
        var list = interpreter._list;
        var index = interpreter._index;
        if (!list || !list[index] || list[index].code !== opcode) return -1;
        if (opcode === 102) return index;
        index++;
        while (list[index] && list[index].code === 401) index++;
        return list[index] && list[index].code === 102 ? index : -1;
    }

    function canCapture() {
        return SceneManager._scene instanceof Scene_Map && !SceneManager.isSceneChanging() &&
            $gameMap && $gamePlayer && !$gamePlayer.isTransferring() && $gameMessage &&
            !$gameMessage.isBusy() && !Graphics.isVideoPlaying();
    }

    function wrapChoiceCommand(name, opcode) {
        var previous = Game_Interpreter.prototype[name];
        Game_Interpreter.prototype[name] = function() {
            var checkpoint = null;
            var reused = false;
            try {
                if (canCapture()) {
                    var index = choicePosition(this, opcode);
                    var owner = index >= 0 ? findOwner($gameMap, this) : null;
                    if (owner) {
                        if (replay && replay.interpreter === this) {
                            checkpoint = replay.metadata;
                            reused = true;
                        } else {
                            checkpoint = createCheckpoint(eventPosition(owner, this, opcode, index));
                        }
                    }
                }
            } catch (error) {
                warn('checkpoint-context');
            }
            var result = previous.apply(this, arguments);
            if (checkpoint && $gameMessage.isChoice() && typeof $gameMessage._choiceCallback === 'function') {
                activeChoice = {
                    entry: checkpoint, interpreter: this, indent: this._indent, callback: $gameMessage._choiceCallback
                };
            } else if (checkpoint && !reused) {
                // A filtered-out group had no player action to revisit.
                try {
                    fs.unlinkSync(path.join(directories.checkpoints, checkpoint.id + '.json'));
                } catch (error) {
                    warn('checkpoint-discard', checkpoint);
                }
            }
            return result;
        };
    }

    wrapChoiceCommand('command102', 102);
    wrapChoiceCommand('command101', 101);

    function withWindowAction(name, action) {
        var previous = Window_ChoiceList.prototype[name];
        Window_ChoiceList.prototype[name] = function() {
            var oldAction = windowAction;
            windowAction = action;
            try { return previous.apply(this, arguments); } finally { windowAction = oldAction; }
        };
    }

    withWindowAction('callOkHandler', 'confirm');
    withWindowAction('callCancelHandler', 'cancel');
    var onChoice = Game_Message.prototype.onChoice;
    Game_Message.prototype.onChoice = function(n) {
        var current = activeChoice && this._choiceCallback === activeChoice.callback ? activeChoice : null;
        if (current) activeChoice = null;
        var result = onChoice.apply(this, arguments);
        if (current && windowAction) {
            var branch = current.interpreter._branch[current.indent];
            if (Number.isInteger(branch)) {
                try {
                    var selection = {
                        format: format,
                        id: createId(),
                        build: build,
                        timestamp: Date.now(),
                        checkpointId: current.entry.id,
                        parentCheckpointId: current.entry.parentCheckpointId,
                        previousSelectionId: current.entry.parentSelectionId,
                        position: current.entry.position,
                        action: windowAction,
                        branchResult: branch
                    };
                    writeRecord(directories.choices, selection.id, selection);
                    head = { checkpointId: selection.checkpointId, selectionId: selection.id };
                } catch (error) {
                    warn('selection-write', current.entry);
                }
            }
        }
        return result;
    };

    // UTA normally merges a shared file across slots. While replaying a checkpoint,
    // keep those operations on the restored view, including its backup operations.
    if (hasCommonStorage) {
        Object.keys(commonMethods).forEach(function(name) {
            var previous = StorageManager[name];
            StorageManager[name] = function() {
                if (commonView) return commonMethods[name].apply(this, arguments);
                return previous.apply(this, arguments);
            };
        });
    }

    function bindingValue(binding) {
        return (binding.isSwitch ? $gameSwitches : $gameVariables).value(binding.id);
    }

    function restoredPreferences() {
        if (typeof ConfigManager.importCustomParams !== 'function' ||
            typeof ConfigManager.getCustomParams !== 'function') return [];
        var bindings = ConfigManager.getCustomParams();
        return Object.keys(bindings).filter(function(symbol) {
            return bindings[symbol].variable > 0;
        }).map(function(symbol) {
            var binding = {
                symbol: symbol,
                id: bindings[symbol].variable,
                isSwitch: symbol.indexOf(ConfigManager._symbolBoolean) >= 0
            };
            binding.rolledBackValue = bindingValue(binding);
            return binding;
        });
    }

    // CustomizeConfigItem imports game variables into preferences on map refresh.
    // Keep the two values independent until an ordinary gameplay write changes the binding.
    if (typeof ConfigManager.importCustomParams === 'function') {
        var importPreferences = ConfigManager.importCustomParams;
        ConfigManager.importCustomParams = function() {
            if (!preferenceFence.length) return importPreferences.apply(this, arguments);
            preferenceFence = preferenceFence.filter(function(binding) {
                return bindingValue(binding) === binding.rolledBackValue;
            });
            var current = preferenceFence.map(function(binding) {
                return { symbol: binding.symbol, value: ConfigManager[binding.symbol] };
            });
            try { return importPreferences.apply(this, arguments); } finally {
                current.forEach(function(item) { ConfigManager[item.symbol] = item.value; });
            }
        };
    }

    function resetHistoryOn(name, needsSuccess) {
        var previous = DataManager[name];
        DataManager[name] = function() {
            var oldView = commonView;
            var before = needsSuccess && (oldView || preferenceFence.length) ? liveState() : null;
            var switches = before && before.contents.switches._data.slice();
            var variables = before && before.contents.variables._data.slice();
            var needsRefresh = before && before.contents.map._needsRefresh;
            commonView = null;
            var success = false;
            try {
                var result = previous.apply(this, arguments);
                success = !needsSuccess || !!result;
                if (success) {
                    head = null;
                    activeChoice = null;
                    preferenceFence = [];
                    restoredSources = new WeakMap();
                }
                return result;
            } finally {
                if (!success) {
                    commonView = oldView;
                    if (before) {
                        // The ordinary save companions may project values even when the slot load failed.
                        before.contents.switches._data = switches;
                        before.contents.variables._data = variables;
                        before.contents.map._needsRefresh = needsRefresh;
                        if ($gameMap !== before.contents.map || $gameSystem !== before.contents.system ||
                            $gameSwitches !== before.contents.switches || $gameVariables !== before.contents.variables ||
                            $gameMessage !== before.message || $gameTemp !== before.temp) recoverFormer(before);
                    }
                }
            }
        };
    }

    resetHistoryOn('setupNewGame', false);
    resetHistoryOn('loadGame', true);

    function resolveChain(map, locator) {
        var initial;
        if (!locator || !Number.isInteger(locator.depth) || locator.depth < 0) return [];
        if (locator.kind === 'map') {
            initial = map._interpreter;
        } else if (locator.kind === 'parallel-event') {
            var event = map._events[locator.id];
            initial = event && event._interpreter;
        } else if (locator.kind === 'parallel-common') {
            var common = map._commonEvents.find(function(event) { return event._commonEventId === locator.id; });
            initial = common && common._interpreter;
        }
        var chain = [];
        for (var frame = initial; frame && chain.length <= locator.depth; frame = frame._childInterpreter) {
            chain.push(frame);
        }
        return chain;
    }

    function validCommonView(view) {
        if (!hasCommonStorage) return view === null;
        return view && [view.current, view.backup].every(function(item) {
            return item === null || (typeof item === 'string' && !!item);
        });
    }

    function readCheckpoint(id) {
        var file = path.join(directories.checkpoints, id + '.json');
        var saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        var entry = saved.metadata;
        if (!entry || entry.format !== format || entry.id !== id || entry.kind !== 'choice' ||
            entry.build !== build || entry.dataVersion !== $dataSystem.versionId || !validPosition(entry.position) ||
            typeof saved.payload !== 'string') {
            throw new Error('Incompatible checkpoint');
        }
        var bytes = Buffer.from(saved.payload, 'base64');
        if (checksum(bytes) !== saved.sha256) throw new Error('Failed checksum');
        var snapshot = JsonEx.parse(zlib.gunzipSync(bytes).toString('utf8'));
        var contents = snapshot.contents;
        var position = entry.position;
        if (!contents || !(contents.map instanceof Game_Map) || !(contents.player instanceof Game_Player) ||
            contents.player.isTransferring() || !(contents.system instanceof Game_System) ||
            contents.system.versionId() !== entry.dataVersion || !(contents.message instanceof Game_Message) ||
            contents.message.isBusy() || contents.message._choiceCallback ||
            !(snapshot.temp instanceof Game_Temp) || !(snapshot.troop instanceof Game_Troop) ||
            !validCommonView(snapshot.common) || contents.map.mapId() !== position.mapId) {
            throw new Error('Invalid pre-choice state');
        }
        var chain = resolveChain(contents.map, position.owner);
        var target = chain[chain.length - 1];
        if (!target || !(target instanceof Game_Interpreter) || !Array.isArray(position.callStack) ||
            chain.length !== position.owner.depth + 1 || chain.length !== position.callStack.length ||
            !chain.every(function(interpreter, index) {
                var expected = position.callStack[index];
                return interpreter._index === expected.index && interpreter.eventId() === expected.eventId;
            }) ||
            target._index !== position.index || target.eventId() !== position.eventId ||
            choicePosition(target, position.opcode) !== position.choiceIndex) {
            throw new Error('Invalid interpreter position');
        }
        return { metadata: entry, snapshot: snapshot, interpreter: target, chain: chain };
    }

    function canRestore() {
        var scene = SceneManager._scene;
        return !queuedRestore && $dataSystem && (scene instanceof Scene_Map || scene instanceof Scene_Title) &&
            SceneManager.isCurrentSceneStarted() && !SceneManager.isSceneChanging() &&
            !SceneManager.isCurrentSceneBusy() && !Graphics.isVideoPlaying() &&
            (!(scene instanceof Scene_Map) || !$gamePlayer || !$gamePlayer.isTransferring());
    }

    function restore(id) {
        if (typeof id !== 'string' || !idPattern.test(id) || !canRestore()) return false;
        var request;
        try {
            request = readCheckpoint(id);
            if (SceneManager._scene instanceof Scene_Title) {
                // There is no old map to tear down. A failed extract can leave the title in place.
                applyRestore(request);
                request.applied = true;
            } else {
                request.departingMap = { screen: Object.assign({}, $gameScreen), temp: Object.assign({}, $gameTemp) };
            }
            queuedRestore = request;
            SceneManager.goto(Scene_Map);
            forwardToChoice = false;
            if (typeof Input !== 'undefined') Input.clear();
            if (typeof TouchInput !== 'undefined') TouchInput.clear();
            return true;
        } catch (error) {
            queuedRestore = null;
            warn(request ? 'restore-apply' : 'restore-read', request && request.metadata);
            return false;
        }
    }

    function onAfterLoad() {
        var playBgm = AudioManager.playBgm;
        var playBgs = AudioManager.playBgs;
        AudioManager.playBgm = function(audio, position) {
            return playBgm.call(this, audio, position === undefined && audio ? audio.pos : position);
        };
        AudioManager.playBgs = function(audio, position) {
            return playBgs.call(this, audio, position === undefined && audio ? audio.pos : position);
        };
        try { $gameSystem.onAfterLoad(); } finally {
            AudioManager.playBgm = playBgm;
            AudioManager.playBgs = playBgs;
        }
    }

    function recoverFormer(former, departingMap) {
        var contents = former.contents;
        try {
            DataManager.extractSaveContents(contents);
        } catch (error) {
            // A failed companion hook must not leave the engine using newly constructed blank objects.
            $gameSystem = contents.system;
            $gameScreen = contents.screen;
            $gameTimer = contents.timer;
            $gameSwitches = contents.switches;
            $gameVariables = contents.variables;
            $gameSelfSwitches = contents.selfSwitches;
            $gameActors = contents.actors;
            $gameParty = contents.party;
            $gameMap = contents.map;
            $gamePlayer = contents.player;
            warn('restore-companion-recovery');
        }
        $gameTemp = former.temp;
        $gameMessage = former.message;
        $gameTroop = former.troop;
        if (departingMap) {
            Object.assign($gameScreen, departingMap.screen);
            Object.assign($gameTemp, departingMap.temp);
        }
        commonView = former.commonView;
        Graphics.frameCount = former.frameCount;
        AudioManager.stopAll();
        AudioManager.playBgm(former.bgm, former.bgm.pos);
        AudioManager.playBgs(former.bgs, former.bgs.pos);
    }

    function liveState() {
        return {
            contents: DataManager.makeSaveContents(),
            temp: $gameTemp,
            message: $gameMessage,
            troop: $gameTroop,
            commonView: commonView,
            frameCount: Graphics.frameCount,
            bgm: AudioManager.saveBgm(),
            bgs: AudioManager.saveBgs()
        };
    }

    function applyRestore(request) {
        var former = liveState();
        var snapshot = request.snapshot;
        try {
            DataManager.createGameObjects();
            DataManager.extractSaveContents(snapshot.contents);
            snapshot.temp._isPlaytest = $gameTemp._isPlaytest;
            $gameTemp = snapshot.temp;
            $gameMessage = snapshot.contents.message;
            $gameTroop = snapshot.troop;
            commonView = snapshot.common;
            AudioManager.stopAll();
            onAfterLoad();
            preferenceFence = restoredPreferences();
        } catch (error) {
            recoverFormer(former, request.departingMap);
            throw error;
        }
        head = request.metadata.parentCheckpointId ? {
            checkpointId: request.metadata.parentCheckpointId,
            selectionId: request.metadata.parentSelectionId
        } : null;
        activeChoice = null;
        restoredSources = new WeakMap();
        request.chain.forEach(function(frame, index) {
            var commonId = request.metadata.position.callStack[index].commonEventId;
            if (commonId > 0) restoredSources.set(frame, { commonId: commonId, list: frame._list });
        });
    }

    // The old Scene_Map.terminate runs before this and clears the old screen's zoom.
    var createMap = Scene_Map.prototype.create;
    Scene_Map.prototype.create = function() {
        if (queuedRestore && SceneManager._scene === this) {
            var request = queuedRestore;
            queuedRestore = null;
            try {
                if (!request.applied) applyRestore(request);
                this._nvcsReplay = request;
            } catch (error) {
                warn('restore-apply', request.metadata);
            }
        }
        return createMap.apply(this, arguments);
    };

    // Regenerate the choice at its saved instruction, before the first map update.
    var startMap = Scene_Map.prototype.start;
    Scene_Map.prototype.start = function() {
        var result = startMap.apply(this, arguments);
        if (!this._nvcsReplay) return result;
        var request = this._nvcsReplay;
        this._nvcsReplay = null;
        if (!canCapture()) {
            warn('replay-unavailable', request.metadata);
            return result;
        }
        replay = request;
        try { request.interpreter.executeCommand(); } finally { replay = null; }
        return result;
    };

    function isForwardingOnMap() {
        return forwardToChoice && SceneManager._scene instanceof Scene_Map &&
            !SceneManager.isSceneChanging() && !Graphics.isVideoPlaying();
    }

    function canAccelerateMap() {
        return isForwardingOnMap() && $gameMap.isEventRunning() && !$gamePlayer.isTransferring() &&
            !$gameMessage.isChoice() && !$gameMessage.isNumberInput() && !$gameMessage.isItemChoice();
    }

    var updateMainMultiply = Scene_Map.prototype.updateMainMultiply;
    Scene_Map.prototype.updateMainMultiply = function() {
        if (!canAccelerateMap()) return updateMainMultiply.apply(this, arguments);
        for (var tick = 0; tick < 10; tick++) {
            this.updateMain();
            if (!canAccelerateMap()) break;
        }
    };

    var terminateMap = Scene_Map.prototype.terminate;
    Scene_Map.prototype.terminate = function() {
        if (!SceneManager.isNextScene(Scene_Map)) forwardToChoice = false;
        return terminateMap.apply(this, arguments);
    };

    var advanceMessage = Window_Message.prototype.isTriggered;
    Window_Message.prototype.isTriggered = function() {
        if (isForwardingOnMap() && !this.isAnySubWindowActive()) return true;
        return advanceMessage.apply(this, arguments);
    };

    var waitForMessage = Window_Message.prototype.updateWait;
    Window_Message.prototype.updateWait = function() {
        if (isForwardingOnMap() && !this.isAnySubWindowActive()) this._waitCount = 0;
        return waitForMessage.apply(this, arguments);
    };

    var startMessageInput = Window_Message.prototype.startInput;
    Window_Message.prototype.startInput = function() {
        var started = startMessageInput.apply(this, arguments);
        if (started) forwardToChoice = false;
        return started;
    };

    function toggleFastForward() {
        if (forwardToChoice) {
            forwardToChoice = false;
            return;
        }
        var scene = SceneManager._scene;
        if (!SceneManager.isCurrentSceneStarted() || SceneManager.isSceneChanging()) return;
        var messageWindow = scene._messageWindow;
        if (!messageWindow || !messageWindow.isAnySubWindowActive()) forwardToChoice = true;
    }

    function openPicker() {
        if (!canRestore()) return;
        var entries = listCheckpoints();
        if (!entries.length) {
            window.alert('NVCS: No checkpoints yet.');
            return;
        }
        var pageSize = 8;
        var page = 0;
        var lastPage = Math.ceil(entries.length / pageSize) - 1;
        for (;;) {
            var rows = entries.slice(page * pageSize, (page + 1) * pageSize);
            var lines = rows.map(function(entry, index) {
                var p = entry.position;
                return (index + 1) + '. ' + entry.id.slice(0, 8) + '  ' +
                    new Date(entry.timestamp).toLocaleString() + '  M' + p.mapId + '/E' + p.eventId + ':' + p.index;
            });
            var answer = window.prompt('NVCS checkpoints  ' + (page + 1) + '/' + (lastPage + 1) +
                '\n\n' + lines.join('\n') + '\n\nNumber to restore, N for next page, P for previous.', '');
            if (answer === null) return;
            answer = answer.trim().toLowerCase();
            if (answer === 'n' && page < lastPage) page++;
            else if (answer === 'p' && page > 0) page--;
            else if (/^[1-8]$/.test(answer) && rows[Number(answer) - 1]) {
                if (!restore(rows[Number(answer) - 1].id)) window.alert('NVCS: Checkpoint unavailable.');
                return;
            } else return;
        }
    }

    // MV maps Alt and Ctrl to the same game action by default.
    delete Input.keyMapper[18];
    var capsLockDown = false;

    function isCapsLock(event) {
        return event.code === 'CapsLock' || event.key === 'CapsLock' || event.keyCode === 20;
    }

    function isAlt(event) {
        return event.code === 'AltLeft' || event.code === 'AltRight' || event.key === 'Alt' ||
            event.key === 'AltGraph' || event.keyCode === 18;
    }

    window.addEventListener('keydown', function(event) {
        if (isAlt(event) || event.altKey) {
            event.stopImmediatePropagation();
            return;
        }
        if (isCapsLock(event)) {
            if (!event.repeat) capsLockDown = true;
            event.stopImmediatePropagation();
            return;
        }
        if ((event.code === 'F7' || event.key === 'F7' || event.keyCode === 118) &&
            !event.ctrlKey && !event.shiftKey && !event.metaKey && SceneManager._scene instanceof Scene_Map) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) toggleFastForward();
            return;
        }
        if (!capsLockDown || (event.code !== 'F6' && event.key !== 'F6' && event.keyCode !== 117) ||
            !event.shiftKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat || !canRestore()) return;
        // A native prompt can absorb the Caps Lock key-up event.
        capsLockDown = false;
        openPicker();
    }, true);

    window.addEventListener('keyup', function(event) {
        if (isCapsLock(event)) {
            capsLockDown = false;
            event.stopImmediatePropagation();
        } else if (isAlt(event)) {
            event.stopImmediatePropagation();
        }
    }, true);

    window.addEventListener('blur', function() { capsLockDown = false; });

    window.NVCS = Object.freeze({ listCheckpoints: listCheckpoints, listChoices: listChoices, restore: restore });
})();
