/* global Bitmap, DataManager, ImageManager,
    Scene_Boot, Scene_Map, Scene_Title, SceneManager, SoundManager, Utils, Window_Base,
    $gameMap, $gameMessage, $gamePlayer, $gameVariables */
(function() {
    'use strict';

    var fs = require('fs');
    var path = require('path');
    var appRoot = path.dirname(process.mainModule.filename);
    var settings = JSON.parse(fs.readFileSync(path.join(appRoot, 'fixture-settings.json'), 'utf8'));
    var resultsFile = path.join(appRoot, 'fixture-result.json');
    var resultVariable = 201;
    var status = document.getElementById('fixture-status');
    var width = 20;
    var height = 15;
    var lastResult = -1;
    var finished = false;

    function audio() {
        return {name: '', pan: 0, pitch: 100, volume: 90};
    }

    function vehicle() {
        return {characterName: '', characterIndex: 0, startMapId: 0, startX: 0, startY: 0, bgm: audio()};
    }

    function system() {
        return {
            gameTitle: 'NVCS 合成测试',
            locale: 'en_US',
            versionId: 101,
            startMapId: 1,
            startX: 9,
            startY: 8,
            partyMembers: [],
            optDisplayTp: false,
            optFollowers: false,
            optTransparent: true,
            magicSkills: [],
            currencyUnit: '',
            menuCommands: [false, false, false, false, true, false],
            windowTone: [0, 0, 0, 0],
            sounds: Array.apply(null, Array(24)).map(audio),
            titleBgm: audio(),
            battleBgm: audio(),
            boat: vehicle(),
            ship: vehicle(),
            airship: vehicle(),
            variables: Array(250).fill(''),
            switches: Array(50).fill(''),
            terms: {
                basic: [],
                commands: ['Fight', 'Escape', 'Attack', 'Guard', 'Item', 'Skill',
                    'Equip', 'Status', 'Formation', 'Save', 'Game End', 'Options'],
                params: [],
                messages: {}
            }
        };
    }

    function command(code, indent, parameters) {
        return {code: code, indent: indent || 0, parameters: parameters || []};
    }

    function setResult(value, indent) {
        return command(122, indent, [resultVariable, resultVariable, 0, 0, value]);
    }

    function choiceGroup(choices, values, cancelValue) {
        var list = [command(102, 0, [choices, cancelValue ? -2 : -1, 0, 2, 0])];
        choices.forEach(function(name, index) {
            list.push(command(402, 0, [index, name]), setResult(values[index], 1), command(0, 1));
        });
        if (cancelValue) {
            list.push(command(403), setResult(cancelValue, 1), command(0, 1));
        }
        list.push(command(404));
        return list;
    }

    function event(id, list) {
        return {
            id: id, x: id, y: 1, name: 'E' + id, note: '',
            pages: [{
                conditions: {},
                image: {tileId: 0, characterName: '', characterIndex: 0, direction: 2, pattern: 1},
                directionFix: false, through: true, walkAnime: false, stepAnime: false,
                moveType: 0, moveSpeed: 3, moveFrequency: 3, priorityType: 0, trigger: 0,
                list: list.concat(command(0))
            }]
        };
    }

    function map() {
        var basic = choiceGroup(['A', 'B'], [1, 2], 3);
        var hidden = choiceGroup(['A if(false)', 'B'], [4, 5], 6);
        var merged = choiceGroup(['A', 'B'], [7, 8]).concat(choiceGroup(['C', 'D'], [9, 10], 11));
        var inline = [command(101, 0, ['', 0, 0, 2]), command(401, 0, ['Inline fixture'])]
            .concat(choiceGroup(['A', 'B'], [12, 13], 14));
        var mappedCancel = choiceGroup(['A', 'B'], [18, 19]);
        mappedCancel[0].parameters[1] = 1;
        var forward = [
            command(230, 0, [75]),
            command(101, 0, ['', 0, 0, 2]), command(401, 0, ['Synthetic wait']),
            command(101, 0, ['', 0, 0, 2]), command(401, 0, ['Synthetic choice'])
        ].concat(choiceGroup(['A', 'B'], [20, 21], 22));
        return {
            width: width, height: height, scrollType: 0, displayName: '', note: '',
            tilesetId: 1, data: Array(width * height * 6).fill(0), encounterList: [], encounterStep: 30,
            autoplayBgm: false, autoplayBgs: false, bgm: audio(), bgs: audio(), disableDashing: false,
            parallaxName: '', parallaxLoopX: false, parallaxLoopY: false, parallaxSx: 0, parallaxSy: 0,
            events: [null, event(1, basic), event(2, hidden), event(3, merged), event(4, inline),
                event(5, [command(117, 0, [1])]), event(6, mappedCancel), event(7, forward)]
        };
    }

    DataManager.loadDatabase = function() {
        this._databaseFiles.forEach(function(file) {
            window[file.name] = [null];
        });
        window.$dataSystem = system();
        window.$dataTilesets = [null, {id: 1, mode: 0, tilesetNames: [], flags: [0x10]}];
        window.$dataMapInfos = [null, {id: 1, name: 'Map 1'}];
        window.$dataCommonEvents = [null, {id: 1, name: 'CE1', trigger: 0, switchId: 0,
            list: choiceGroup(['A', 'B'], [15, 16], 17).concat(command(0))}];
    };

    DataManager.loadMapData = function(mapId) {
        if (mapId !== 1) {
            throw new Error('Unexpected fixture map');
        }
        window.$dataMap = map();
        this.onLoad(window.$dataMap);
    };

    // Generated colors for the stock MV window layout.
    function windowSkin() {
        var skin = new Bitmap(192, 192);
        skin.fillRect(0, 0, 96, 96, '#16243b');
        skin.fillRect(96, 0, 96, 96, '#7183a4');
        skin.fillRect(96, 96, 48, 48, '#375d88');
        skin.fillRect(144, 144, 48, 48, '#f7fafc');
        return skin;
    }

    var skin;
    ImageManager.reserveSystem = function() { return this.loadEmptyBitmap(); };
    var loadSystem = ImageManager.loadSystem;
    ImageManager.loadSystem = function(filename) {
        if (filename === 'Window') {
            skin = skin || windowSkin();
            return skin;
        }
        return filename ? this.loadEmptyBitmap() : loadSystem.apply(this, arguments);
    };
    Scene_Boot.prototype.isGameFontLoaded = function() { return true; };
    Window_Base.prototype.standardFontFace = function() { return 'sans-serif'; };
    SoundManager.preloadImportantSounds = function() {};

    var boot = Scene_Boot.prototype.start;
    Scene_Boot.prototype.start = function() {
        boot.apply(this, arguments);
        if (settings.mode !== 'Restart') {
            SceneManager.goto(Scene_Map);
        }
    };

    function sceneReady() {
        var scene = SceneManager._scene;
        return scene instanceof Scene_Map && scene.isActive() &&
            !SceneManager.isSceneChanging() && $gameMap.mapId() === 1 && !$gamePlayer.isTransferring();
    }

    function branchResult() {
        return $gameVariables.value(resultVariable);
    }

    function titleReady() {
        var scene = SceneManager._scene;
        return scene instanceof Scene_Title && scene.isActive() && SceneManager.isCurrentSceneStarted() &&
            !SceneManager.isSceneChanging() && !SceneManager.isCurrentSceneBusy();
    }

    function canBegin() {
        return sceneReady() && !$gameMessage.isBusy() && !$gameMap.isEventRunning();
    }

    function begin(id) {
        if (!canBegin() || !$gameMap.event(id)) {
            return false;
        }
        // The zero baseline belongs in every pre-choice snapshot.
        $gameVariables.setValue(resultVariable, 0);
        $gameMap.event(id).start();
        return true;
    }

    function choiceWindow() {
        var scene = SceneManager._scene;
        return scene && scene._messageWindow && scene._messageWindow._choiceWindow;
    }

    function choose(index) {
        var choice = choiceWindow();
        if (index < 0) {
            choice.processCancel();
        } else {
            choice.select(index);
            choice.processOk();
        }
    }

    function waitFor(condition, detail) {
        return new Promise(function(resolve, reject) {
            var start = Date.now();
            var timer = setInterval(function() {
                try {
                    if (condition()) {
                        clearInterval(timer);
                        resolve();
                    } else if (Date.now() - start >= 10000) {
                        clearInterval(timer);
                        reject(new Error('Timed out: ' + detail));
                    }
                } catch (error) {
                    clearInterval(timer);
                    reject(error);
                }
            }, 16);
        });
    }

    function waitForChoice() {
        return waitFor(function() {
            var choice = choiceWindow();
            return sceneReady() && choice && choice.active && choice.isOpen();
        }, 'choice window ready');
    }

    function waitForBranch(expected) {
        return waitFor(function() { return branchResult() === expected && canBegin(); },
            'branch ' + expected);
    }

    async function baseline() {
        var cases = [
            ['plain A', 1, 0, 1], ['plain B', 1, 1, 2], ['cancel', 1, -1, 3],
            ['hidden A', 2, 0, 5], ['merged group', 3, 3, 10], ['merged cancel', 3, -1, 11],
            ['inline 101/102', 4, 1, 13], ['nested common event', 5, 1, 16],
            ['cancel mapped to B', 6, -1, 19]
        ];
        var outcomes = [];
        for (var i = 0; i < cases.length; i++) {
            var test = cases[i];
            if (!begin(test[1])) {
                throw new Error('Fixture event could not begin');
            }
            await waitForChoice();
            choose(test[2]);
            await waitForBranch(test[3]);
            outcomes.push({test: test[0], result: branchResult()});
        }
        return outcomes;
    }

    function finish(outcomes, error) {
        if (finished) {
            return;
        }
        finished = true;
        var profile = path.resolve(appRoot, '..', 'profile');
        var isolatedProfile = nw.App.fullArgv.some(function(argument) {
            var prefix = '--user-data-dir=';
            if (argument.indexOf(prefix) !== 0) {
                return false;
            }
            var directory = argument.slice(prefix.length).replace(/^"|"$/g, '');
            return path.resolve(directory).toLowerCase() === profile.toLowerCase();
        }) && fs.existsSync(path.join(profile, 'Default'));
        var result = {
            ok: !error, mode: settings.mode, engine: Utils.RPGMAKER_VERSION,
            nw: process.versions.nw, node: process.versions.node,
            isolatedProfile: isolatedProfile,
            tests: outcomes || (error && error.fixtureOutcomes) || [], error: error ? error.message : undefined,
            errorAt: error && error.stack ? error.stack.match(/(?:fixture|verification)\.js:\d+/g) : undefined
        };
        if (settings.mode === 'Interactive') {
            if (error) {
                status.textContent = result.error;
            }
            return;
        }
        fs.writeFileSync(resultsFile, JSON.stringify(result, null, 2), 'utf8');
        nw.App.quit();
    }

    // Collect startup errors before the engine prints its own error overlay.
    window.addEventListener('error', function(event) {
        finish(null, event.error || new Error(event.message || 'Startup error'));
    });

    var catchException = SceneManager.catchException;
    SceneManager.catchException = function(error) {
        finish(null, error);
        if (settings.mode === 'Interactive') {
            catchException.apply(this, arguments);
        }
    };

    window.NVCSFixture = {
        begin: begin,
        canBegin: canBegin,
        choose: choose,
        waitForChoice: waitForChoice,
        waitForBranch: waitForBranch,
        waitFor: waitFor,
        titleReady: titleReady,
        branchResult: branchResult
    };

    window.addEventListener('load', function() {
        var ready = settings.mode === 'Restart' ? titleReady : canBegin;
        waitFor(ready, 'fixture scene ready').then(function() {
            if (settings.mode === 'Interactive') {
                document.addEventListener('keydown', function(event) {
                    if (!event.repeat && /^[1-6]$/.test(event.key)) {
                        begin(Number(event.key));
                    }
                });
                setInterval(function() {
                    var value = branchResult();
                    if (value !== lastResult) {
                        lastResult = value;
                        status.textContent = '1 普通 · 2 隐藏 · 3 合并 · 4 内联 · 5 公共事件 · 6 取消映射'
                            + '　当前结果 ' + value;
                    }
                }, 100);
                return;
            }
            var tests = settings.mode === 'Baseline' ? baseline : window.NVCSFixtureVerification;
            if (typeof tests !== 'function') {
                throw new Error('The verification script is missing');
            }
            return tests(window.NVCSFixture, settings).then(function(outcomes) { finish(outcomes); });
        }).catch(function(error) { finish(null, error); });
    });
})();
