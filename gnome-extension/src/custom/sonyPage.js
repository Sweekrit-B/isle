// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sony tab: headphone battery, noise cancelling / ambient sound, and the equalizer preset, through sonyd's
// Unix socket (structured IPC, version 1). sonyd owns the Bluetooth connection, so the tab and Sony Device Center
// share it; without sonyd the tab says so and changes nothing.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {iconButton, label} from '../widgets.js';
import {socketJson} from './io.js';
import {PolledPage, row, segmented, value} from './polledPage.js';
import {DEFAULT_AMBIENT, batteryText, connectionText, presetName, replyData, request, stepPreset} from './sonyRules.js';

const SOCKET = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'sony-device-center.sock']);
/** sonyd answers a snapshot from its cache; a write waits for the headset's acknowledgement (up to 30 s queued). */
const SNAPSHOT_TIMEOUT_S = 5;

export const SonyPage = GObject.registerClass(
class SonyPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'sony', title: 'Sony', appId: 'sony-device-center.desktop', pollMs: 2000});
        this._state = null;
        /** The last ambient level above zero: ANC and Off report 0, which would be a wrong level to restore. */
        this._ambientLevel = DEFAULT_AMBIENT;

        this._battery = value();
        row(this.body, 'Battery', this._battery);

        this._noise = segmented([['off', 'Off'], ['cancelling', 'Noise cancelling'], ['ambient', 'Ambient']],
            mode => this._setNoise(mode));
        row(this.body, 'Noise', this._noise);

        const eq = new St.BoxLayout({style_class: 'isle-custom-stepper', x_expand: true, x_align: Clutter.ActorAlign.END});
        this._eqBack = iconButton('isle-chevron-left-symbolic', 'isle-custom-step', () => this._stepEq(-1),
            {accessibleName: 'Previous preset'});
        this._eqName = label('—', 'isle-custom-value isle-custom-preset');
        this._eqNext = iconButton('isle-chevron-right-symbolic', 'isle-custom-step', () => this._stepEq(1),
            {accessibleName: 'Next preset'});
        eq.add_child(this._eqBack);
        eq.add_child(this._eqName);
        eq.add_child(this._eqNext);
        row(this.body, 'Equalizer', eq);

        this._error = label('', 'isle-custom-note');
        this.body.add_child(this._error);
    }

    async refresh(cancellable) {
        const reply = await socketJson(SOCKET, request('snapshot'), cancellable, SNAPSHOT_TIMEOUT_S);
        if (!this.alive(cancellable))
            return;
        const {data, error} = replyData(reply);
        if (error) {
            this._state = null;
            this.status = error;
            this._battery.text = '—';
            this._enable(false);
            return;
        }
        this._show(data);
    }

    _show(state) {
        this._state = state;
        this.status = connectionText(state);
        const caps = state.capabilities ?? {};
        this._battery.text = state.connected ? batteryText(state.battery) : '—';
        const noise = state.noiseControl ?? {};
        if (noise.ambientLevel > 0)
            this._ambientLevel = noise.ambientLevel;
        this._noise.select(state.connected ? noise.mode : null);
        this._eqName.text = state.connected && caps.equalizer ? presetName(state.equalizer) : '—';
        this._enable(state.connected, caps);
        // An error stays until the next change succeeds, as in the app.
        if (state.connected && !state.lastError)
            this._error.text = '';
    }

    _enable(connected, caps = {}) {
        this._noise.enabled = connected && (caps.anc || caps.ambient);
        const eq = connected && Boolean(caps.equalizer);
        for (const button of [this._eqBack, this._eqNext]) {
            button.reactive = eq;
            button.opacity = eq ? 255 : 110;
        }
    }

    _setNoise(mode) {
        if (!this._state?.connected)
            return;
        this._noise.select(mode);
        if (mode === 'ambient')
            this._send('ambient', {level: this._ambientLevel, focusOnVoice: Boolean(this._state.noiseControl?.focusOnVoice)});
        else
            this._send('anc', {enabled: mode === 'cancelling'});
    }

    _stepEq(step) {
        if (!this._state?.connected)
            return;
        const preset = stepPreset(this._state.equalizer?.preset, step);
        this._state.equalizer = {preset, presetName: ''};
        this._eqName.text = presetName(this._state.equalizer);
        this._send('eqPreset', {preset});
    }

    /** A write: the reply is the state after the headset acknowledged it, or an error shown under the rows. */
    _send(method, params) {
        this.act(async cancellable => {
            const {data, error} = replyData(await socketJson(SOCKET, request(method, params), cancellable));
            if (!this.alive(cancellable))
                return;
            this._error.text = error ? `Not changed: ${error}` : '';
            if (data)
                this._show(data);
        });
    }
});
