// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sony tab's reading of sonyd: `node --experimental-default-type=module --test tests/extension/*.test.js`.

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
    batteryText, connectionText, presetName, replyData, request, stepPreset,
} from '../../gnome-extension/src/custom/sonyRules.js';

test('requests carry version 1, a fresh id, and params only when given', () => {
    const a = request('snapshot');
    const b = request('anc', {enabled: true});
    assert.equal(a.version, 1);
    assert.equal(a.params, undefined);
    assert.notEqual(a.id, b.id);
    assert.deepEqual(b.params, {enabled: true});
});

test('replies give data or the error message', () => {
    assert.deepEqual(replyData({ok: true, data: {connected: true}}), {data: {connected: true}});
    assert.deepEqual(replyData({ok: false, error: {code: 'Timeout', message: 'No reply'}}), {error: 'No reply'});
    assert.deepEqual(replyData(null), {error: 'sonyd is not running'});
});

test('connection and battery text', () => {
    assert.equal(connectionText({connected: true, name: 'WH-1000XM5'}), 'WH-1000XM5');
    assert.equal(connectionText({connected: false, name: 'WH-1000XM5', connectionState: 'retrying'}), 'WH-1000XM5 reconnecting');
    assert.equal(batteryText({main: 80, left: null, right: null, case: null, charging: true}), '80% · charging');
    assert.equal(batteryText({main: null, left: 70, right: 75, case: 40, charging: false}), 'L 70% · R 75% · Case 40%');
    assert.equal(batteryText({main: null, left: null, right: null, case: null}), '—');
});

test('presets step around the list, and Manual starts over at Off', () => {
    assert.equal(stepPreset(0x00, 1), 0x10);
    assert.equal(stepPreset(0x00, -1), 0x17);
    assert.equal(stepPreset(0x17, 1), 0x00);
    assert.equal(stepPreset(0xa0, 1), 0x00);
    assert.equal(presetName({preset: 0x16, presetName: ''}), 'Bass Boost');
    assert.equal(presetName({preset: 0xa0, presetName: 'Manual'}), 'Manual');
});
