// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// The Sound tab: which Spotify Connect device plays (a Sonos speaker, this computer, a phone), and how the LED strip
// and lamp follow sound, including a delay for a speaker that plays late. Both go through LED Controller's local
// server (127.0.0.1:8765), which holds the Spotify sign-in and the lights; without it the tab says so. Spotify is set
// up once in LED Controller's own Sound tab.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';

import {pillButton} from '../widgets.js';
import {http} from './io.js';
import {PillSlider, PolledPage, box, caption, note, segmented, toggleSwitch, value} from './polledPage.js';

const SERVER = 'http://127.0.0.1:8765';
const STYLES = [['spectrum', 'Spectrum'], ['range', 'Range'], ['cover', 'Cover']];
const LIGHTS = [['strip', 'Strip'], ['lamp', 'Lamp']];
/** The most devices shown; the playing one is always among them. */
const MOST_DEVICES = 4;
/** How long a change made here wins over older reads, and an error stays shown. */
const SETTLE_MS = 2500;
/** LED Controller's longest delay for the lights, in ms. */
const MAX_DELAY_MS = 5000;

/** `text` cut to `most` characters with an ellipsis. */
function shorten(text, most = 16) {
    return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

export const SoundPage = GObject.registerClass(
class SoundPage extends PolledPage {
    _init(daemon, size) {
        super._init(daemon, size, {name: 'sound', appId: 'led-controller.desktop', pollMs: 3000, spacing: 12});
        this._status = null;
        this._player = null;
        this._changed = 0;
        this._error = {text: '', at: 0};
        this._deviceKey = null;

        const top = box('isle-custom-row');
        this._playing = value('', {x_expand: true, x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER});
        this._playing.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        top.add_child(this._playing);
        top.add_child(this.openButton());
        this.add_child(top);

        this._content = box('isle-sound-content', {vertical: true, y_expand: true});
        const devicesRow = this._row('Play on');
        this._devices = box('isle-sound-devices', {x_expand: true});
        devicesRow.add_child(this._devices);
        this._devicesNote = note('', {y_align: Clutter.ActorAlign.CENTER});
        devicesRow.add_child(this._devicesNote);

        const followRow = this._row('Lights');
        this._sync = {};
        for (const [light, text] of LIGHTS) {
            this._sync[light] = toggleSwitch(`${text} follows sound`, on => this._setSync(light, on));
            followRow.add_child(this._sync[light]);
            followRow.add_child(note(text, {y_align: Clutter.ActorAlign.CENTER}));
        }
        followRow.add_child(box('', {x_expand: true}));
        this._mic = toggleSwitch('Use the microphone', on => this._setSettings({mic: on}));
        followRow.add_child(this._mic);
        followRow.add_child(note('Microphone', {y_align: Clutter.ActorAlign.CENTER}));
        // Plays clicks through the speaker and measures when the microphone hears them, to set Delay.
        this._calibrate = pillButton('Calibrate', 'isle-pill-small', () => this._startCalibration());
        followRow.add_child(this._calibrate);

        const colorsRow = this._row('Colors');
        this._styles = segmented(STYLES, style => this._setSettings({style}), {styleClass: 'isle-sound-styles'});
        colorsRow.add_child(this._styles);
        // Range: low sounds take the first hue, high sounds the second.
        this._from = new PillSlider({styleClass: 'isle-custom-hue', trackHeight: 10,
            onRelease: level => this._setSettings({from: Math.round(level * 359)})});
        this._to = new PillSlider({styleClass: 'isle-custom-hue', trackHeight: 10,
            onRelease: level => this._setSettings({to: Math.round(level * 359)})});
        colorsRow.add_child(this._from);
        colorsRow.add_child(this._to);

        const smoothRow = this._row('Smooth');
        this._smooth = new PillSlider({trackHeight: 4,
            onRelease: level => this._setSettings({smooth: Math.round(level * 100)})});
        smoothRow.add_child(this._smooth);
        this._smoothValue = value('', {x_expand: false, style_class: 'isle-custom-value isle-leds-amount',
            y_align: Clutter.ActorAlign.CENTER});
        smoothRow.add_child(this._smoothValue);
        // Holds the colors back for a speaker that plays late, such as a Sonos over AirPlay (about 2 s).
        smoothRow.add_child(caption('Delay', {style_class: 'isle-custom-caption isle-sound-delay',
            y_align: Clutter.ActorAlign.CENTER}));
        this._delay = new PillSlider({trackHeight: 4,
            onRelease: level => this._setSettings({delay: Math.round(level * MAX_DELAY_MS / 10) * 10})});
        smoothRow.add_child(this._delay);
        this._delayValue = value('', {x_expand: false, style_class: 'isle-custom-value isle-leds-amount',
            y_align: Clutter.ActorAlign.CENTER});
        smoothRow.add_child(this._delayValue);
        this.add_child(this._content);

        this._message = note('', {x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
            y_expand: true});
        this.add_child(this._message);
        this._show();
    }

    /** A labelled row inside the content. */
    _row(name) {
        const line = box('isle-custom-row');
        line.add_child(caption(name, {style_class: 'isle-custom-caption isle-leds-label',
            y_align: Clutter.ActorAlign.CENTER}));
        this._content.add_child(line);
        return line;
    }

    _post(path, data) {
        this._changed = Date.now();
        this.act(async cancellable => {
            const reply = await http('POST', `${SERVER}${path}`, {body: JSON.stringify(data)}, cancellable);
            if (reply && reply.status >= 400)
                this._error = {text: reply.text || 'LED Controller refused the change', at: Date.now()};
        });
    }

    _setSettings(change) {
        Object.assign(this._status.music, change);
        this._show();
        this._post('/settings', change);
    }

    _startCalibration() {
        this._status.music.calibration = {state: 'listening', message: 'Playing clicks through the speaker for about 15 s.'};
        this._show();
        this._post('/calibrate', {});
    }

    _setSync(light, on) {
        this._status[light].sync = on;
        this._show();
        this._post('/command', {device: light, name: 'sync', value: on});
    }

    _pickDevice(id) {
        for (const device of this._player.devices)
            device.active = device.id === id;
        this._show();
        this._post('/spotify', {action: 'device', id});
    }

    /** The device buttons, rebuilt only when the devices themselves change. */
    _showDevices(devices) {
        const shown = devices.slice(0, MOST_DEVICES);
        const active = devices.find(device => device.active);
        if (active && !shown.includes(active))
            shown[shown.length - 1] = active;
        const key = shown.map(({id, name}) => `${id}:${name}`).join('|');
        if (key !== this._deviceKey) {
            this._deviceKey = key;
            this._devices.destroy_all_children();
            this._deviceButtons = segmented(shown.map(({id, name}) => [id, shorten(name)]), id => this._pickDevice(id),
                {styleClass: 'isle-sound-device-list'});
            this._devices.add_child(this._deviceButtons);
        }
        this._deviceButtons.select(active?.id ?? null);
    }

    _show() {
        const status = this._status;
        this._content.visible = Boolean(status);
        this._message.visible = !status;
        if (!status) {
            this._message.text = 'LED Controller is not running';
            this._playing.text = '';
            return;
        }
        const player = this._player;
        const error = Date.now() - this._error.at < SETTLE_MS * 2 ? this._error.text : '';
        const playing = player?.playing;
        const calibration = status.music.calibration ?? {state: 'idle', message: ''};
        this._calibrate.reactive = calibration.state !== 'listening';
        this._calibrate.opacity = calibration.state === 'listening' ? 100 : 255;
        this._playing.text = error || (calibration.state !== 'idle' && calibration.message) || player?.message
            || (playing ? `${playing.title}  ·  ${playing.device}` : '')
            || (status.music.connected ? 'Nothing playing on Spotify' : 'Spotify not connected');

        // Devices need a sign-in that allows switching, made in LED Controller.
        let why = '';
        if (!status.music.connected)
            why = 'Connect Spotify in LED Controller to switch devices';
        else if (player && !player.can_switch)
            why = 'Connect Spotify again in LED Controller to switch devices';
        else if (player && player.devices.length === 0)
            why = 'No Spotify device is awake. Open Spotify on one.';
        this._devicesNote.text = why;
        this._devicesNote.visible = Boolean(why) || !player;
        this._devices.visible = !why && Boolean(player);
        if (!why && player)
            this._showDevices(player.devices);

        for (const [light] of LIGHTS) {
            const state = status[light];
            this._sync[light].on = Boolean(state?.sync);
            // A light that is not connected cannot follow sound.
            this._sync[light].reactive = Boolean(state?.connected);
            this._sync[light].opacity = state?.connected ? 255 : 100;
        }
        const {style, from, to, mic, smooth, delay = 0} = status.music;
        this._mic.on = mic;
        this._styles.select(style);
        this._from.visible = this._to.visible = style === 'range';
        this._from.value = from / 359;
        this._to.value = to / 359;
        this._smooth.value = smooth / 100;
        this._smoothValue.text = `${smooth}%`;
        this._delay.value = delay / MAX_DELAY_MS;
        this._delayValue.text = `${(delay / 1000).toFixed(2)} s`;
    }

    async refresh(cancellable) {
        const read = async path => {
            const reply = await http('GET', `${SERVER}${path}`, {}, cancellable);
            try {
                return reply?.status === 200 ? JSON.parse(reply.text) : null;
            } catch {
                return null;
            }
        };
        const status = await read('/status');
        // Spotify is asked only when it is connected; LED Controller asks it once per read.
        const player = status?.music?.connected ? await read('/spotify/player') : null;
        if (!this.alive(cancellable))
            return;
        // Replies that may predate a change made here keep what was changed.
        if (Date.now() - this._changed < SETTLE_MS)
            return;
        this._status = status;
        this._player = player;
        this._show();
    }
});
