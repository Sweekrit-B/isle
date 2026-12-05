// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Sweekrit Bhatnagar

// Asynchronous file reads and commands for the custom tabs: nothing here blocks GNOME Shell. Each resolves to null
// when the file, command or device is not there, so a page shows that state instead of failing.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';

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

/** Sends `request` as one JSON line over the Unix socket at `path` and resolves to the reply's parsed line, or null
 * (no socket, refused, timed out, unparsable). One request per connection, as sonyd expects. */
export function socketJson(path, request, cancellable = null, timeoutSeconds = 35) {
    return new Promise(resolve => {
        const client = new Gio.SocketClient({timeout: timeoutSeconds});
        client.connect_async(new Gio.UnixSocketAddress({path}), cancellable, (_client, result) => {
            let connection;
            try {
                connection = client.connect_finish(result);
            } catch {
                resolve(null);
                return;
            }
            const done = value => {
                connection.close_async(GLib.PRIORITY_DEFAULT, null, () => {});
                resolve(value);
            };
            const bytes = new TextEncoder().encode(`${JSON.stringify(request)}\n`);
            connection.get_output_stream().write_all_async(bytes, GLib.PRIORITY_DEFAULT, cancellable, (stream, written) => {
                try {
                    stream.write_all_finish(written);
                } catch {
                    done(null);
                    return;
                }
                const input = new Gio.DataInputStream({base_stream: connection.get_input_stream()});
                input.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (_input, read) => {
                    try {
                        const [line] = input.read_line_finish_utf8(read);
                        done(line ? JSON.parse(line) : null);
                    } catch {
                        done(null);
                    }
                });
            });
        });
    });
}

let session = null;

/** An HTTP request to a local service: resolves to {status, text}, or null when nothing answers. */
export function http(method, url, {body = null, headers = {}} = {}, cancellable = null) {
    session ??= new Soup.Session({timeout: 10});
    const message = Soup.Message.new(method, url);
    if (!message)
        return Promise.resolve(null);
    for (const [name, value] of Object.entries(headers))
        message.get_request_headers().replace(name, value);
    if (body !== null)
        message.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(body)));
    return new Promise(resolve => {
        session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable, (_session, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                resolve({status: message.get_status(), text: decoder.decode(bytes.get_data() ?? new Uint8Array())});
            } catch {
                resolve(null);
            }
        });
    });
}

