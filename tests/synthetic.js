/* global Game_Interpreter, Window_ChoiceList, SceneManager, Scene_Map, Scene_Title, Graphics, DataManager */
'use strict';

const vehicle = { startMapId: 0, startX: 0, startY: 0, characterName: '', characterIndex: 0 };
$dataSystem = {
    versionId: 1701, boat: vehicle, ship: vehicle, airship: vehicle,
    switches: new Array(20), variables: new Array(20)
};
$dataMap = { events: [] };
$dataCommonEvents = [null];

var fixtureBranches = [];
var fixtureCallbackCalls = 0;
var fixtureSourceTouches = 0;
Game_Interpreter.prototype.command900 = function() {
    fixtureBranches.push(this._params[0]);
    return true;
};
const baselineOnChoice = Game_Message.prototype.onChoice;
Game_Message.prototype.onChoice = function(n) {
    fixtureCallbackCalls++;
    return baselineOnChoice.call(this, n);
};

function command(code, indent, ...parameters) {
    return { code, indent, parameters };
}

function fixtureList(scenario) {
    if (scenario === 'hidden') {
        return [
            command(102, 0, ['A if(false)', 'B if(false)'], -2, 0, 2, 0),
            command(402, 0, 0), command(900, 1, 0), command(402, 0, 1), command(900, 1, 1),
            command(403, 0), command(900, 1, -2), command(404, 0), command(0, 0)
        ];
    }
    if (scenario === 'mapped') {
        return [
            command(102, 0, ['A if(false)', 'B'], -1, 0, 2, 0),
            command(402, 0, 0), command(900, 1, 0), command(402, 0, 1), command(900, 1, 1), command(404, 0),
            command(102, 0, ['C'], -2, 0, 2, 0),
            command(402, 0, 0), command(900, 1, 10), command(403, 0), command(900, 1, -2), command(404, 0),
            command(0, 0)
        ];
    }
    if (scenario === 'mappedCancel') {
        return [
            command(102, 0, ['A if(false)', 'B'], 1, 0, 2, 0),
            command(402, 0, 0), command(900, 1, 0), command(402, 0, 1), command(900, 1, 1), command(404, 0),
            command(0, 0)
        ];
    }
    const basic = [
        command(102, 0, ['A', 'B'], -2, 0, 2, 0),
        command(402, 0, 0), command(900, 1, 0), command(402, 0, 1), command(900, 1, 1),
        command(403, 0), command(900, 1, -2), command(404, 0)
    ];
    if (scenario === 'two') basic.push(command(230, 0, 1), ...basic.slice());
    if (scenario === 'message') basic.unshift(command(101, 0, '', 0, 0, 2), command(401, 0, 'Synthetic'));
    return [...basic, command(0, 0)];
}

function fixtureStart(scenario, options) {
    fixtureBranches = [];
    fixtureCallbackCalls = 0;
    fixtureSourceTouches = 0;
    DataManager.createGameObjects();
    Graphics.frameCount = 20;
    $gameMap._mapId = 1;
    $gameMessage._choiceCallback = null;
    SceneManager._scene = options.title ? new Scene_Title() : new Scene_Map();
    SceneManager._nextScene = null;
    SceneManager._sceneStarted = true;
    if (scenario === 'title') {
        $gamePlayer.reserveTransfer(1, 0, 0, 2, 0);
        return;
    }
    if (options.nested) {
        $dataCommonEvents[7] = { id: 7, list: fixtureList(scenario) };
        $gameMap._interpreter.setup([command(117, 0, 7), command(0, 0)], 4);
    } else {
        $gameMap._interpreter.setup(fixtureList(scenario), 4);
    }
}

function fixtureInterpreter() {
    var current = $gameMap._interpreter;
    while (current._childInterpreter) current = current._childInterpreter;
    return current;
}

function fixtureState() {
    const current = fixtureInterpreter();
    return {
        ready: $gameMessage.isChoice(),
        callback: typeof $gameMessage._choiceCallback === 'function',
        position: current._index,
        wait: current._waitMode,
        mapped: $gameMessage.choiceResults(),
        branches: fixtureBranches,
        calls: fixtureCallbackCalls,
        mapId: $gameMap.mapId(),
        zoom: $gameScreen.zoomScale()
    };
}

function fixtureTick() {
    Graphics.frameCount++;
    if (SceneManager.isSceneChanging()) {
        SceneManager.changeScene();
        SceneManager._scene.start();
        SceneManager._sceneStarted = true;
    }
    if (SceneManager._scene instanceof Scene_Map) {
        $gameMap.refreshIfNeeded();
        $gameMap._interpreter.update();
    }
}

function fixtureSettle(action, index) {
    var choice = new Window_ChoiceList();
    choice.index = function() { return index; };
    choice.close = function() {};
    choice._messageWindow = {
        terminateMessage: function() { $gameMessage.clear(); },
        forceClear: function() {}
    };
    if (action === 'cancel') choice.callCancelHandler();
    else choice.callOkHandler();
    fixtureTick();
    return fixtureBranches[fixtureBranches.length - 1];
}
