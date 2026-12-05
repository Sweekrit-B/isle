// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// Asynchronous file reads and commands for the custom tabs: nothing here blocks GNOME Shell. Each resolves to null
// when the file, command or device is not there, so a page shows that state instead of failing.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

const decoder = new TextDecoder();

/** The text of `path`, or null. */
export function readText(path, cancellable = null) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(cancellable, (file, result) => {
            try {
                const [, bytes] = file.load_contents_finish(result);
                resolve(decoder.decode(bytes));
            } catch {
                resolve(null);
            }
        });
    });
}

/** The standard output of `argv` when it exits with 0, or null (missing program, failure, cancelled). */
export function run(argv, cancellable = null) {
    if (!GLib.find_program_in_path(argv[0]))
        return Promise.resolve(null);
    return new Promise(resolve => {
        let process;
        try {
            process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            resolve(null);
            return;
        }
        process.communicate_utf8_async(null, cancellable, (_process, result) => {
            try {
                const [, stdout] = process.communicate_utf8_finish(result);
                resolve(process.get_successful() ? stdout : null);
            } catch {
                process.force_exit();
                resolve(null);
            }
        });
    });
}

/** The installed app with desktop file `id`, or null. */
export function findApp(id) {
    return Shell.AppSystem.get_default().lookup_app(id);
}
