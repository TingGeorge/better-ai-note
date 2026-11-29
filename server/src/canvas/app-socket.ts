// The one connection from this server to the Invic app's Unix socket, shared by every canvas tool
// call of every query. One JSON object per line:
//   {"id":1,"method":"get_scene","params":{…}}  ->  {"id":1,"ok":true,"result":…}
//                                                or {"id":1,"ok":false,"error":"…"}
import type { Socket } from "bun";

// macOS's sockaddr_un holds 104 bytes, the closing zero byte included
const MAX_SOCKET_PATH_BYTES = 103;

type PendingCall = {
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
};

type AppReply = {
    id: number;
    ok: boolean;
    result?: unknown;
    error?: string;
};

const pending = new Map<number, PendingCall>();
const encoder = new TextEncoder();
let nextId = 1;
let connecting: Promise<Socket> | undefined;
let outbox = new Uint8Array(0);

/**
 * Sends one request to the app and waits for its reply. Concurrent calls share the connection;
 * replies are matched by id. `signal` is the tool call's own (extra.signal): once it is aborted,
 * nothing more is sent and the caller stops waiting.
 * ponytail: no per-call timeout (the Swift client gave up after 180 s); add one if the app can hang.
 */
export async function callApp(
    method: string,
    params: object,
    signal: AbortSignal | undefined,
): Promise<unknown> {
    throwIfCancelled(method, signal);
    const socket = await connect();

    // The call may have been cancelled while the connection was opening
    throwIfCancelled(method, signal);

    const id = nextId;
    nextId += 1;
    const reply = new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });

        // ponytail: a line already queued still goes out (cutting it would break the stream),
        // so the app may still apply it; only the wait ends here
        const stopWaiting = () => {
            pending.delete(id);
            reject(new Error(`cancelled while waiting for the Invic app to answer ${method}`));
        };
        signal?.addEventListener("abort", stopWaiting, { once: true });
    });

    const line = encoder.encode(`${JSON.stringify({ id, method, params })}\n`);
    const queued = new Uint8Array(outbox.length + line.length);
    queued.set(outbox);
    queued.set(line, outbox.length);
    outbox = queued;
    flush(socket);
    return reply;
}

function throwIfCancelled(method: string, signal: AbortSignal | undefined) {
    if (signal?.aborted) {
        throw new Error(`cancelled before ${method} reached the Invic app`);
    }
}

/** Opens the connection on the first call, and again after the app closed it (e.g. it restarted). */
function connect(): Promise<Socket> {
    if (connecting) {
        return connecting;
    }

    const socketPath = appSocketPath();

    // Per connection: a character cut in half by a disconnect must not reach the next connection.
    // stream: true keeps a UTF-8 character that is split across chunks for the next chunk.
    const decoder = new TextDecoder();
    // The unfinished last line, in pieces: a multi-MB render_image reply is joined once, instead of
    // being copied and searched again on every chunk
    let lineParts: string[] = [];

    connecting = Bun.connect({
        unix: socketPath,
        socket: {
            data(_socket, chunk) {
                const text = decoder.decode(chunk, { stream: true });
                let lineStart = 0;
                let newline = text.indexOf("\n");
                while (newline >= 0) {
                    lineParts.push(text.slice(lineStart, newline));
                    const line = lineParts.join("");

                    // Taken off before settling, so a line that fails can never be read again
                    lineParts = [];
                    lineStart = newline + 1;
                    settle(line);
                    newline = text.indexOf("\n", lineStart);
                }

                if (lineStart < text.length) {
                    lineParts.push(text.slice(lineStart));
                }
            },
            drain(socket) {
                flush(socket);
            },
            close() {
                connecting = undefined;
                outbox = new Uint8Array(0);
                for (const call of pending.values()) {
                    call.reject(new Error("the Invic app closed the connection"));
                }
                pending.clear();
            },
        },
    }).catch((error: { code?: string }) => {
        connecting = undefined;
        const notRunning = error.code === "ENOENT" || error.code === "ECONNREFUSED";
        if (notRunning) {
            throw new Error(`The Invic app is not running (no socket at ${socketPath}).`);
        }
        throw error;
    });
    return connecting;
}

/** The app listens on `$INVIC_HOME/bridge.sock` (AppPaths.socketPath in the Swift shell). */
function appSocketPath(): string {
    const home = Bun.env.INVIC_HOME;
    if (!home) {
        throw new Error("INVIC_HOME is not set, so the Invic app's socket cannot be found.");
    }

    const socketPath = `${home}/bridge.sock`;
    const bytes = encoder.encode(socketPath).length;
    if (bytes > MAX_SOCKET_PATH_BYTES) {
        throw new Error(
            `The Invic app's socket path is ${bytes} bytes, over the macOS limit of ` +
                `${MAX_SOCKET_PATH_BYTES}: ${socketPath}`,
        );
    }

    return socketPath;
}

function settle(line: string) {
    if (!line.trim()) {
        return;
    }

    // A broken line is skipped, not thrown: throwing here would lose every later reply too.
    // ponytail: the call it answered then waits until it is cancelled (there is no per-call timeout)
    let reply: AppReply;
    try {
        reply = JSON.parse(line);
    } catch (error) {
        console.error(
            `Skipped a reply from the Invic app that is not JSON (${line.length} chars): ${error}`,
        );
        return;
    }

    if (typeof reply !== "object" || reply === null) {
        console.error(
            `Skipped a reply from the Invic app that is not an object: ${line.slice(0, 200)}`,
        );
        return;
    }

    const call = pending.get(reply.id);
    if (!call) {
        return; // its caller was cancelled and stopped waiting
    }

    pending.delete(reply.id);
    if (reply.ok) {
        call.resolve(reply.result ?? null);
    } else {
        call.reject(new Error(reply.error ?? "unknown error from the Invic app"));
    }
}

/** Bun's write() does not queue: it returns how many bytes the kernel took; drain() sends the rest. */
function flush(socket: Socket) {
    if (outbox.length === 0) {
        return;
    }

    const written = socket.write(outbox);
    if (written > 0) {
        outbox = outbox.subarray(written);
    }
}
