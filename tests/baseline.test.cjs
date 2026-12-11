'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createRuntime, scratch } = require('./runtime.cjs');

test('stock interpreter and installed choice hooks reach the synthetic reference branches', t => {
    const directory = scratch(t, 'baseline-');
    const mv = createRuntime(directory);
    const cases = [
        ['basic', 'confirm', 0, 0], ['basic', 'confirm', 1, 1], ['basic', 'cancel', 0, -2],
        ['mapped', 'confirm', 0, 1], ['mapped', 'confirm', 1, 10], ['mapped', 'cancel', 0, -2],
        ['mappedCancel', 'cancel', 0, 1], ['message', 'confirm', 1, 1]
    ];
    for (const [scenario, action, index, expected] of cases) {
        mv.start(scenario, { nested: scenario === 'message' });
        mv.tick();
        assert.equal(mv.state().ready, true);
        assert.equal(mv.settle(action, index), expected);
        assert.equal(mv.state().calls, 1);
    }
});
