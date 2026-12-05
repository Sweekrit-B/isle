// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// What the fork's tabs share: a heading with a status line and an Open app button, rows below, and a poll that runs
// only while the tab is on screen. A subclass builds its rows in `this.body` and implements `refresh(cancellable)`,
// which reads asynchronously and updates the rows; `refresh` may throw, and the next poll still comes.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {label, pillButton} from '../widgets.js';
import {Page} from '../pages/page.js';
import {findApp} from './io.js';

export const PolledPage = GObject.registerClass(
class PolledPage extends Page {
    /** `appId` is the desktop file the Open app button starts; `pollMs` how often `refresh` runs while shown. */
    _init(daemon, {height}, {name, title, appId, pollMs}) {
        super._init(daemon, {
            style_class: `isle-page isle-custom isle-${name}`,
            layout_manager: new Clutter.BoxLayout({orientation: Clutter.Orientation.VERTICAL}),
            height,
        });
        this.name = name;
        this._appId = appId;
        this._pollMs = pollMs;
        this._cancellable = null;

        const bar = new St.BoxLayout({style_class: 'isle-custom-bar'});
        bar.add_child(label(title, 'isle-custom-heading'));
        this._status = label('', 'isle-custom-status', {x_expand: true});
        bar.add_child(this._status);
        this._open = pillButton('Open app', 'isle-pill-small', () => this._openApp());
        bar.add_child(this._open);
        this.add_child(bar);

        this.body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'isle-custom-body',
            y_expand: true});
        this.add_child(this.body);

        this.connect('destroy', () => this._cancellable?.cancel());
    }

    /** The heading's status, beside the title: a device's state, or why the tab cannot show it. */
    set status(text) {
        this._status.text = text;
    }

    /** Whether an await that began with `cancellable` may still touch the page. */
    alive(cancellable) {
        return !this._destroyed && this.active && !cancellable.is_cancelled();
    }

    onActivate() {
        this._open.visible = findApp(this._appId) !== null;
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

    /** Runs `action` (a promise-returning write), then reads again; the page's cancellable goes to `action`. */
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
        // One read at a time: a write's `refreshNow` during a slow read waits for the read to end.
        // Shown again meanwhile, the wait is for the new showing's cancellable.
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

    _openApp() {
        findApp(this._appId)?.activate();
        this.emit('request-close');
    }

    async refresh(_cancellable) {}
});

/** A row: a name on the left, then `children`, with the last one pushed to the right edge. */
export function row(parent, name, ...children) {
    const box = new St.BoxLayout({style_class: 'isle-custom-row'});
    box.add_child(label(name, 'isle-custom-name'));
    for (const child of children)
        box.add_child(child);
    parent.add_child(box);
    return box;
}

/** A value label for the right end of a row. */
export function value(text = '—') {
    return label(text, 'isle-custom-value', {x_expand: true, x_align: Clutter.ActorAlign.END});
}

/**
 * Isle's segmented switch over `options` ([key, text]); `onPick(key)` runs on a click. Returns the box, with
 * `select(key)` to light the current one (none for an unknown key) and `enabled` to grey it out.
 */
export function segmented(options, onPick) {
    const box = new St.BoxLayout({style_class: 'isle-segmented isle-custom-segmented'});
    const buttons = new Map();
    for (const [key, text] of options) {
        const button = new St.Button({style_class: 'isle-segment', label: text, can_focus: true, toggle_mode: false});
        button.connect('clicked', () => onPick(key));
        buttons.set(key, button);
        box.add_child(button);
    }
    box.select = key => {
        for (const [each, button] of buttons)
            button.checked = each === key;
    };
    Object.defineProperty(box, 'enabled', {
        set(enabled) {
            for (const button of buttons.values())
                button.reactive = enabled;
            box.opacity = enabled ? 255 : 110;
        },
    });
    return box;
}
