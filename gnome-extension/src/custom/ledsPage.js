// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The LEDs tab, one light at a time: power, color or white with warmth, brightness and the strip's effects for the
// LED strip and the sunset lamp, through LED Controller's local server (127.0.0.1:8765). Each light takes one
// Bluetooth connection, which LED Controller holds, best as its background led-controller.service so no window
// needs to be open; without it the tab says so. The keyboard is shown, not changed: every keyboard write replaces
// its whole saved lighting, which the app alone knows.
// The server reports only power and sound sync, so the color, brightness and effect shown are the last ones sent from
// here. Sound makes the light follow this computer's sound; its colors and Spotify are set up in the app.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {icon, pillButton} from '../widgets.js';
import {http} from './io.js';
import {PillSlider, PolledPage, box, caption, note, segmented, value} from './polledPage.js';
import {EFFECTS, PRESETS, WHITES, rgb, warmthColor, warmthName, warmthOf} from './ledRules.js';

const SERVER = 'http://127.0.0.1:8765';
const DEVICES = [['strip', 'Strip'], ['lamp', 'Lamp'], ['keyboard', 'Keyboard']];
const [, WARM_HUE, WARM_WHITE] = WHITES[0];
const SOUND = ['SOUND', 'Sound'];

export const LedsPage = GObject.registerClass(
class LedsPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'leds', appId: 'led-controller.desktop', pollMs: 2000,
            spacing: 12});
        this._device = 'strip';
        this._status = null;
        // What was last sent to each light: warm white on the strip, the app's sunset orange on the lamp.
        this._looks = {
            strip: {hue: WARM_HUE, white: WARM_WHITE, brightness: 100, effect: 'STEADY'},
            lamp: {hue: 10.6, white: 0, brightness: 100, effect: 'STEADY'},
        };

        const top = box('isle-custom-row isle-leds-top');
        this._devices = segmented(DEVICES, device => this._pick(device));
        top.add_child(this._devices);
        top.add_child(new St.Widget({x_expand: true}));
        // Disconnect hands the shown light to its phone app or another computer; Connect takes it back.
        this._link = pillButton('Disconnect', 'isle-pill-small isle-leds-link', () => this._toggleConnection());
        top.add_child(this._link);
        top.add_child(this.openButton());
        this.add_child(top);

        this._main = box('isle-leds-main', {y_expand: true});
        this._power = new St.Button({style_class: 'isle-leds-power', can_focus: true, accessible_name: 'Power',
            y_align: Clutter.ActorAlign.CENTER});
        this._powerIcon = new St.Icon({icon_size: 26});
        this._power.set_child(this._powerIcon);
        this._power.connect('clicked', () => {
            const on = !this._on();
            this._send('power', on, () => this._setOn(on));
        });
        this._main.add_child(this._power);

        const controls = box('isle-leds-controls', {vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        const first = box('isle-custom-row');
        this._kind = segmented([['color', 'Color'], ['white', 'White']], kind => this._pickKind(kind),
            {styleClass: 'isle-leds-kind'});
        first.add_child(this._kind);
        this._whites = segmented(WHITES.map(([name]) => [name, name]), name => {
            const [, hue, white] = WHITES.find(([each]) => each === name);
            this._setColor({hue, white});
        });
        first.add_child(this._whites);
        this._swatches = box('isle-custom-swatches', {y_align: Clutter.ActorAlign.CENTER});
        this._swatchButtons = PRESETS.map(([name, hue, white]) => {
            const swatch = new St.Button({style_class: 'isle-custom-swatch', can_focus: true, accessible_name: name,
                style: `background-color: rgb(${rgb(hue, white).join(',')});`, y_align: Clutter.ActorAlign.CENTER});
            swatch.connect('clicked', () => this._setColor({hue, white}));
            this._swatches.add_child(swatch);
            return {swatch, hue, white};
        });
        first.add_child(this._swatches);
        controls.add_child(first);

        this._warmth = this._sliderRow(controls, 'Warmth', 'isle-custom-warmth', 10,
            level => this._setColor(warmthColor(Math.round(level * 200 - 100))));
        this._hue = this._sliderRow(controls, 'Hue', 'isle-custom-hue', 10, level => {
            const {white} = this._look();
            this._setColor({hue: Math.round(level * 359), white: white === 100 ? 0 : white});
        });
        this._brightness = this._sliderRow(controls, 'Brightness', '', 4, level => {
            const brightness = Math.max(1, Math.round(level * 100));
            this._send('brightness', brightness, () => {
                this._look().brightness = brightness;
                this._showLook();
            });
        });

        this._effectRow = box('isle-custom-row');
        this._effectRow.add_child(caption('Effects', {style_class: 'isle-custom-caption isle-leds-label',
            y_align: Clutter.ActorAlign.CENTER}));
        // The lamp has no effects, only sound sync.
        this._effects = {
            strip: segmented([...EFFECTS, SOUND], effect => this._setEffect(effect)),
            lamp: segmented([EFFECTS[0], SOUND], effect => this._setEffect(effect)),
        };
        for (const effects of Object.values(this._effects))
            this._effectRow.add_child(effects);
        controls.add_child(this._effectRow);
        this._main.add_child(controls);
        this.add_child(this._main);

        this._message = note('', {x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
            y_expand: true});
        this.add_child(this._message);
        this._showDevice();
        this._showLook();
    }

    /** A labelled slider row with its value at the right end. */
    _sliderRow(parent, name, styleClass, trackHeight, onRelease) {
        const line = box('isle-custom-row');
        line.add_child(caption(name, {style_class: 'isle-custom-caption isle-leds-label',
            y_align: Clutter.ActorAlign.CENTER}));
        const slider = new PillSlider({styleClass, trackHeight, onRelease});
        line.add_child(slider);
        const text = value('', {x_expand: false, style_class: 'isle-custom-value isle-leds-amount',
            y_align: Clutter.ActorAlign.CENTER});
        line.add_child(text);
        parent.add_child(line);
        return {line, slider, value: text};
    }

    _look() {
        return this._looks[this._device];
    }

    _on() {
        return Boolean(this._status?.[this._device]?.power);
    }

    _pick(device) {
        this._device = device;
        this._showDevice();
        this._showLook();
    }

    _pickKind(kind) {
        // White starts at the app's warm white; Color at its orange preset.
        this._setColor(kind === 'white' ? {hue: WARM_HUE, white: WARM_WHITE} : {hue: 25, white: 0});
    }

    _setColor({hue, white}) {
        this._send('color', rgb(hue, white), () => {
            Object.assign(this._look(), {hue, white, effect: 'STEADY'});
            this._setOn(true);
        });
    }

    _setEffect(effect) {
        if (effect === 'SOUND') {
            // LED Controller switches the light on once; its colors then come from the sound.
            this._send('sync', true, () => {
                this._status[this._device].sync = true;
                this._setOn(true);
            });
            return;
        }
        if (effect === 'STEADY') {
            this._setColor(this._look());
            return;
        }
        this._send('effect', effect, () => {
            this._look().effect = effect;
            this._setOn(true);
        });
    }

    /** Shows the light on or off before the next read confirms it. */
    _setOn(on) {
        const state = this._status?.[this._device];
        if (state)
            state.power = on;
        this._showLook();
    }

    /** Lights the controls for the shown light's last look. */
    _showLook() {
        if (this._device === 'keyboard')
            return;
        const look = this._look();
        const warmth = warmthOf(look);
        const white = warmth !== null;
        this._kind.select(white ? 'white' : 'color');
        this._whites.visible = white;
        this._swatches.visible = !white;
        this._warmth.line.visible = white;
        this._hue.line.visible = !white;
        if (white) {
            this._whites.select(WHITES.find(([, hue, share]) => hue === look.hue && share === look.white)?.[0] ?? null);
            this._warmth.slider.value = (warmth + 100) / 200;
            this._warmth.value.text = warmthName(warmth);
        } else {
            this._hue.slider.value = look.hue / 359;
            this._hue.value.text = `${Math.round(look.hue)}°`;
            for (const {swatch, hue, white: share} of this._swatchButtons)
                swatch.checked = look.effect === 'STEADY' && hue === look.hue && share === look.white;
        }
        this._brightness.slider.value = look.brightness / 100;
        this._brightness.value.text = `${look.brightness}%`;
        const sync = Boolean(this._status?.[this._device]?.sync);
        for (const [device, effects] of Object.entries(this._effects)) {
            effects.visible = device === this._device;
            effects.select(sync ? 'SOUND' : look.effect);
        }

        // The power button glows in the light's color while it is on.
        const on = this._on();
        const [r, g, b] = rgb(look.hue, look.white);
        this._power.style = on
            ? `background-color: rgb(${r},${g},${b}); box-shadow: 0 0 30px rgba(${r},${g},${b},0.7);` : '';
        this._power.checked = on;
        this._power.accessible_name = on ? 'Turn off' : 'Turn on';
        this._powerIcon.gicon = icon(on ? 'isle-custom-power-dark' : 'isle-custom-power');
    }

    /** Lets go of the shown light so other apps can connect, or takes it back. */
    _toggleConnection() {
        const state = this._status?.[this._device];
        if (!state)
            return;
        const keep = Boolean(state.released);
        // Shown at once; LED Controller takes a few seconds to let go of the light or find it again.
        state.released = !keep;
        state.connected = false;
        state.message = `${keep ? 'Connecting to' : 'Disconnecting'} the ${this._device}`;
        this._showDevice();
        this.act(cancellable => http('POST', `${SERVER}/command`, {
            body: JSON.stringify({device: this._device, name: 'connection', value: keep}),
        }, cancellable));
    }

    /** Shows the controls, or why the shown light cannot be changed here. */
    _showDevice() {
        this._devices.select(this._device);
        const state = this._status?.[this._device];
        const ready = this._device !== 'keyboard' && Boolean(state?.connected);
        // Only a LED Controller that knows how to let go reports `released`.
        this._link.visible = this._device !== 'keyboard' && typeof state?.released === 'boolean';
        this._link.label = state?.released ? 'Connect' : 'Disconnect';
        this._main.visible = ready;
        this._message.visible = !ready;
        if (!this._status)
            this._message.text = 'LED Controller is not running';
        else if (this._device === 'keyboard')
            this._message.text = `${state?.connected ? 'Keyboard connected' : state?.message || 'Keyboard not connected'}`
                + ' · change its lighting in the app';
        else
            this._message.text = state?.message || 'Not connected';
    }

    async refresh(cancellable) {
        const reply = await http('GET', `${SERVER}/status`, {}, cancellable);
        if (!this.alive(cancellable))
            return;
        let status = null;
        try {
            status = reply?.status === 200 ? JSON.parse(reply.text) : null;
        } catch {}
        this._status = status;
        this._showDevice();
        this._showLook();
    }

    /** Shows the change at once (`shown`), then sends it; the app queues it and the next read shows the result. */
    _send(name, value, shown) {
        const device = this._device;
        const state = this._status?.[device];
        // A color, effect or the power button ends sound sync, as LED Controller does.
        if (state && ['color', 'effect', 'power'].includes(name))
            state.sync = false;
        shown();
        this.act(cancellable => http('POST', `${SERVER}/command`, {body: JSON.stringify({device, name, value})},
            cancellable));
    }
});
