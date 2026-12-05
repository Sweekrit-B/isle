// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The LEDs tab: power, a color preset and brightness for the LED strip and the sunset lamp, through LED Controller's
// local server (127.0.0.1:8765). Each light takes one Bluetooth connection, which the app holds, so the tab works
// only while the app runs and otherwise says so. The keyboard is shown, not changed: every keyboard write replaces
// its whole saved lighting, which the app alone knows.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {http} from './io.js';
import {PolledPage, row, segmented, value} from './polledPage.js';

const SERVER = 'http://127.0.0.1:8765';
/** LED Controller's own presets (index.html PRESETS): name, hue, white share (%). */
const PRESETS = [['Red', 0, 0], ['Orange', 25, 0], ['Yellow', 55, 0], ['Green', 120, 0], ['Teal', 180, 0],
    ['Blue', 240, 0], ['Purple', 285, 0], ['Pink', 330, 40]];
const BRIGHTNESS = [[25, '25'], [50, '50'], [100, '100']];
const LIGHTS = [['strip', 'Strip'], ['lamp', 'Lamp']];

/** LED Controller's rgb(hue, white), so a swatch sends the color the app's own preset would. */
export function presetRgb(hue, white) {
    return [5, 3, 1].map(n => {
        const k = (n + hue / 60) % 6;
        return Math.round(255 * (1 - (1 - white / 100) * Math.max(0, Math.min(k, 4 - k, 1))));
    });
}

export const LedsPage = GObject.registerClass(
class LedsPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'leds', title: 'LEDs', appId: 'led-controller.desktop', pollMs: 2000});
        this._lights = new Map(LIGHTS.map(([device, name]) => [device, this._lightRow(device, name)]));
        this._keyboard = value();
        row(this.body, 'Keyboard', this._keyboard);
    }

    _lightRow(device, name) {
        const power = segmented([[false, 'Off'], [true, 'On']], on => this._send(device, 'power', on, () => power.select(on)));
        const swatches = new St.BoxLayout({style_class: 'isle-custom-swatches'});
        for (const [title, hue, white] of PRESETS) {
            const color = presetRgb(hue, white);
            const swatch = new St.Button({style_class: 'isle-custom-swatch', can_focus: true, accessible_name: title,
                style: `background-color: rgb(${color.join(',')});`, y_align: Clutter.ActorAlign.CENTER});
            swatch.connect('clicked', () => this._send(device, 'color', color, () => power.select(true)));
            swatches.add_child(swatch);
        }
        const brightness = segmented(BRIGHTNESS, level => this._send(device, 'brightness', level, () => brightness.select(level)));
        brightness.x_expand = true;
        brightness.x_align = Clutter.ActorAlign.END;
        const note = value();
        row(this.body, name, power, swatches, brightness, note);
        return {power, swatches, brightness, note};
    }

    async refresh(cancellable) {
        const reply = await http('GET', `${SERVER}/status`, {}, cancellable);
        if (!this.alive(cancellable))
            return;
        let status = null;
        try {
            status = reply?.status === 200 ? JSON.parse(reply.text) : null;
        } catch {}
        this.status = status ? '' : 'LED Controller is closed';
        for (const [device, light] of this._lights) {
            const state = status?.[device];
            const ready = Boolean(state?.connected);
            for (const control of [light.power, light.swatches, light.brightness])
                control.visible = ready;
            light.note.visible = !ready;
            light.note.text = state?.message || '—';
            if (ready)
                light.power.select(state.power ?? null);
        }
        const keyboard = status?.keyboard;
        this._keyboard.text = !keyboard ? '—'
            : `${keyboard.connected ? 'Connected' : keyboard.message || 'Not connected'} · change it in the app`;
    }

    /** Shows the change at once (`shown`), then sends it; the app queues it and the next read shows the result. */
    _send(device, name, value, shown) {
        shown();
        this.act(cancellable => http('POST', `${SERVER}/command`, {body: JSON.stringify({device, name, value})},
            cancellable));
    }
});
