// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The LEDs tab's color model: `node --experimental-default-type=module --test tests/extension/*.test.js`.

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {rgb, warmthColor, warmthName, warmthOf} from '../../gnome-extension/src/custom/ledRules.js';

test('rgb matches LED Controller for presets and whites', () => {
    assert.deepEqual(rgb(0, 0), [255, 0, 0]);
    assert.deepEqual(rgb(240, 0), [0, 0, 255]);
    assert.deepEqual(rgb(0, 100), [255, 255, 255]);
    assert.deepEqual(rgb(30, 55), [255, 198, 140]);
});

test('warmth round-trips through the Warmth slider color', () => {
    for (const warmth of [-100, -40, 0, 64, 100])
        assert.equal(warmthOf(warmthColor(warmth)), warmth);
    assert.equal(warmthOf({hue: 30, white: 55}), 64);
    assert.equal(warmthOf({hue: 240, white: 0}), null);
    assert.equal(warmthName(64), 'Warm');
    assert.equal(warmthName(0), 'Neutral');
    assert.equal(warmthName(-67), 'Cool');
});
