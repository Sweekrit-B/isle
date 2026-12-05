// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sony tab's reading of sonyd: `node --experimental-default-type=module --test tests/extension/*.test.js`.

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
    artworkName, batteryLevel, batteryText, connectionText, curveLevels, presetIcon, presetName, presetPosition, replyData,
    request, statusText, stepPreset,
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

test('artwork follows the app\'s choice by name, and the ring the emptier side', () => {
    assert.equal(artworkName('WH-1000XM5'), 'wh-1000xm5.png');
    assert.equal(artworkName('WF-1000XM4'), 'wf-1000xm4.png');
    assert.equal(artworkName('LE_WH-1000XM6'), 'wh-1000xm6.png');
    assert.equal(artworkName('WH-CH520'), null);
    assert.equal(artworkName(undefined), null);
    assert.equal(batteryLevel({main: 80}), 0.8);
    assert.equal(batteryLevel({main: null, left: 70, right: 40}), 0.4);
    assert.equal(batteryLevel({main: null, left: null, right: null}), null);
    assert.equal(batteryLevel(null), null);
});

test('the status line under the name', () => {
    assert.equal(statusText({connected: true, battery: {main: 80}}), 'Connected · 80%');
    assert.equal(statusText({connected: true, battery: null}), 'Connected');
    assert.equal(statusText({connected: false, connectionState: 'retrying'}), 'Reconnecting');
    assert.equal(statusText({connected: false}), 'Not connected');
});

test('preset symbols, positions and the sound curve', () => {
    assert.equal(presetIcon(0x16), 'isle-custom-eq-bass');
    assert.equal(presetIcon(0xa0), 'isle-custom-eq-manual');
    assert.equal(presetPosition(0x16), '8 of 9');
    assert.equal(presetPosition(0xa0), 'Custom');
    assert.deepEqual(curveLevels([10, 5, 0, -5, -10], false), [1, 0.5, 0, -0.5, -1]);
    assert.deepEqual(curveLevels([12, 6, 0], true), [1, 0, -1]);
    assert.deepEqual(curveLevels(undefined, false), []);
});
