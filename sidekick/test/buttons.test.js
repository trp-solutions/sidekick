const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ButtonActions, buttonAction } = require('../lib/buttons');

test('unconfigured double clicks use the corresponding press action', async () => {
    const calls = [];
    const actions = {
        button1Pressed: { action: 'request', type: 'POST', url: 'https://example.com/one' },
        button2Pressed: { action: 'request', type: 'POST', url: 'https://example.com/two' },
        button1DoubleClicked: { action: 'request', type: 'POST', url: 'https://example.com/double' },
    };
    const buttons = new ButtonActions({ actions, fetch: async url => {
        calls.push(url);
        return { ok: true };
    }});
    assert.equal(buttonAction(actions, 7), actions.button1DoubleClicked);
    assert.equal(buttonAction(actions, 8), actions.button2Pressed);
    await buttons.trigger(7);
    await buttons.trigger(8);
    assert.deepEqual(calls, ['https://example.com/double', 'https://example.com/two']);
    delete actions.button1DoubleClicked;
    await buttons.trigger(7);
    assert.equal(calls.at(-1), 'https://example.com/one');
});
