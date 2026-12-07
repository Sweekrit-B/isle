// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// What the fork's tabs share: a poll that runs only while the tab is on screen, writes that read back at once, an
// Open app button, and the small controls their layouts are built from. A subclass lays out its own content and
// implements `refresh(cancellable)`, which reads asynchronously and updates it; `refresh` may throw, and the next
// poll still comes.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {px} from '../compat.js';
import {Slider, label, pillButton} from '../widgets.js';
import {Page} from '../pages/page.js';
import {findApp} from './io.js';

export const PolledPage = GObject.registerClass(
class PolledPage extends Page {
    /** `appId` is the desktop file the Open app button starts; `pollMs` how often `refresh` runs while shown;
     * `spacing` the gap between the page's children in CSS pixels (a layout manager ignores CSS spacing). */
    _init(daemon, {height}, {name, appId, pollMs, vertical = true, spacing = 8}) {
        super._init(daemon, {
            style_class: `isle-page isle-custom isle-${name}`,
            layout_manager: new Clutter.BoxLayout({
                orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL,
                spacing: px(spacing),
            }),
            height,
        });
        this.name = name;
        this._appId = appId;
        this._pollMs = pollMs;
        this._cancellable = null;
        this._openButtons = [];
        this.connect('destroy', () => this._cancellable?.cancel());
    }

    /** An Open app pill for the tab's full application; hidden while that app is not installed. */
    openButton() {
        const button = pillButton('Open app', 'isle-pill-small isle-custom-open', () => {
            findApp(this._appId)?.activate();
            this.emit('request-close');
        });
        this._openButtons.push(button);
        return button;
    }

    /** Whether an await that began with `cancellable` may still touch the page. */
    alive(cancellable) {
        return !this._destroyed && this.active && !cancellable.is_cancelled();
    }

    onActivate() {
        const installed = findApp(this._appId) !== null;
        for (const button of this._openButtons)
            button.visible = installed;
        this._cancellable = new Gio.Cancellable();
        this._poll(this._cancellable);
    }

    onDeactivate() {
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    /** Reads again now (after a change), instead of at the next poll. */
    refreshNow() {
        if (this._cancellable) {
            this.cancel('poll');
            this._poll(this._cancellable);
        }
    }

    /** Runs `action` (a promise-returning write, given the page's cancellable), then reads again. */
    async act(action) {
        const cancellable = this._cancellable;
        if (!cancellable)
            return;
        try {
            await action(cancellable);
        } catch (error) {
            console.error(`Isle ${this.name} tab: ${error}`);
        }
        if (this.alive(cancellable))
            this.refreshNow();
    }

    async _poll(cancellable) {
        // One read at a time; shown again meanwhile, the next read is for the new showing's cancellable.
        if (this._reading) {
            this._again = cancellable;
            return;
        }
        this._reading = true;
        try {
            await this.refresh(cancellable);
        } catch (error) {
            console.error(`Isle ${this.name} tab: ${error}`);
        }
        this._reading = false;
        const again = this._again;
        this._again = null;
        if (again && !again.is_cancelled() && !this._destroyed) {
            this._poll(again);
            return;
        }
        if (this.alive(cancellable))
            this.later('poll', this._pollMs, () => this._poll(cancellable));
    }

    async refresh(_cancellable) {}
});

/** A vertical or horizontal box with Isle's spacing in CSS. */
export function box(styleClass, {vertical = false, ...props} = {}) {
    return new St.BoxLayout({
        style_class: styleClass,
        orientation: vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL,
        ...props,
    });
}

/** A small uppercase caption ("KEYBOARD"). */
export function caption(text, props = {}) {
    return label(text.toUpperCase(), 'isle-custom-caption', props);
}

/** A value label, by default pushed to the right end of its row. */
export function value(text = '—', props = {}) {
    return label(text, 'isle-custom-value', {x_expand: true, x_align: Clutter.ActorAlign.END, ...props});
}

/** A dim note. */
export function note(text = '', props = {}) {
    return label(text, 'isle-custom-note', props);
}

/** A row: `children` laid left to right. */
export function row(...children) {
    const line = box('isle-custom-row');
    for (const child of children)
        line.add_child(child);
    return line;
}

/**
 * Isle's segmented switch over `options` ([key, text]); `onPick(key)` runs on a click. Returns the box, with
 * `select(key)` to light the current one (none for an unknown key) and `enabled` to grey it out.
 */
export function segmented(options, onPick, {styleClass = ''} = {}) {
    const group = box(`isle-segmented isle-custom-segmented ${styleClass}`);
    const buttons = new Map();
    for (const [key, text] of options) {
        const button = new St.Button({style_class: 'isle-segment', label: text, can_focus: true, x_expand: true});
        button.connect('clicked', () => onPick(key));
        buttons.set(key, button);
        group.add_child(button);
    }
    group.select = key => {
        for (const [each, button] of buttons)
            button.checked = each === key;
    };
    Object.defineProperty(group, 'enabled', {
        set(enabled) {
            for (const button of buttons.values())
                button.reactive = enabled;
            group.opacity = enabled ? 255 : 100;
        },
    });
    return group;
}

/** An on/off switch; `onToggle(on)` runs on a click. `on` sets it without a click. */
export function toggleSwitch(accessibleName, onToggle) {
    const button = new St.Button({style_class: 'isle-custom-switch', can_focus: true, accessible_name: accessibleName,
        y_align: Clutter.ActorAlign.CENTER});
    button.set_child(new St.Widget({style_class: 'isle-custom-switch-knob', y_align: Clutter.ActorAlign.CENTER,
        translation_x: -px(6)}));
    let on = false;
    button.connect('clicked', () => onToggle(!on));
    Object.defineProperty(button, 'on', {
        get: () => on,
        set(value) {
            on = Boolean(value);
            button.checked = on;
            // St.Bin centres the 14 px knob in the 26 px inside the switch, whatever its alignment: slide it 6 px.
            button.get_child().translation_x = on ? px(6) : -px(6);
        },
    });
    return button;
}

/**
 * Isle's slider with its knob always shown and a taller track; `styleClass` can paint the track (a gradient image)
 * and hide the fill. `onRelease(value)` runs when a drag or click ends, with the value in 0..1.
 */
export const PillSlider = GObject.registerClass(
class PillSlider extends Slider {
    _init({styleClass = '', trackHeight = 4, onRelease = null} = {}) {
        super._init();
        this.add_style_class_name(`isle-custom-slider ${styleClass}`);
        this.x_expand = true;
        this.y_align = Clutter.ActorAlign.CENTER;
        this._trackHeight = trackHeight;
        this._knob.opacity = 255;
        if (onRelease)
            this.connect('released', (_slider, level) => onRelease(level));
    }

    _syncKnob() {
        this._knob.opacity = 255;
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const [width, height] = [box.get_width(), box.get_height()];
        const track = px(this._trackHeight);
        const knob = px(14);
        const y = Math.round((height - track) / 2);
        this._width = width;
        this._filled = Math.round(width * this._value);
        const place = (actor, x, top, w, h) => {
            const area = new Clutter.ActorBox();
            area.set_origin(x, top);
            area.set_size(w, h);
            actor.allocate(area);
        };
        place(this._track, 0, y, width, track);
        place(this._fill, 0, y, this._filled, track);
        place(this._knob, Math.round(width * this._value - knob / 2), Math.round((height - knob) / 2), knob, knob);
    }
});

/**
 * A line of the values of the last `windowMs`, placed by when they were taken (newest at the right edge), drawn with
 * Cairo. Values are 0..1, or any size with `autoscale`, which scales the line to the largest value shown.
 */
export const Sparkline = GObject.registerClass(
class Sparkline extends St.DrawingArea {
    _init({width, height, windowMs = 60000, autoscale = false}) {
        super._init({style_class: 'isle-custom-sparkline', y_align: Clutter.ActorAlign.CENTER});
        this._windowMs = windowMs;
        this._autoscale = autoscale;
        /** [time in ms, value or null for a gap], oldest first. */
        this._values = [];
        this.set_size(px(width), px(height));
        // Values added while hidden are drawn when the line is next shown.
        this.connect('notify::mapped', () => this.mapped && this.queue_repaint());
    }

    /** Adds a value taken now (null for a gap), drops the ones older than the window, and redraws when shown. */
    push(value) {
        const now = GLib.get_monotonic_time() / 1000;
        this._values.push([now, value]);
        while (this._values.length && this._values[0][0] < now - this._windowMs)
            this._values.shift();
        if (this.mapped)
            this.queue_repaint();
    }

    clear() {
        this._values = [];
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const now = GLib.get_monotonic_time() / 1000;
        const scale = this._autoscale
            ? Math.max(1e-6, ...this._values.map(([, value]) => value ?? 0)) : 1;
        const points = this._values.filter(([, value]) => value !== null).map(([time, value]) => [
            width * (1 - (now - time) / this._windowMs),
            height - 1 - Math.min(1, Math.max(0, value / scale)) * (height - 2),
        ]);
        if (points.length > 1) {
            cr.moveTo(points[0][0], height);
            points.forEach(([x, y]) => cr.lineTo(x, y));
            cr.lineTo(points.at(-1)[0], height);
            cr.closePath();
            cr.setSourceRGBA(1, 1, 1, 0.08);
            cr.fill();
            cr.moveTo(...points[0]);
            points.slice(1).forEach(([x, y]) => cr.lineTo(x, y));
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.setLineWidth(px(1.5));
            cr.setLineJoin(1);
            cr.stroke();
        }
        cr.$dispose();
    }
});
