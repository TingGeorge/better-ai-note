import { timingSafeEqual } from "node:crypto";
import { fstatSync } from "node:fs";

import { generate } from "./generate/index.ts";
import { transcribe } from "./transcribe/index.ts";

type RouteHandler = (request: Request) => Response | Promise<Response>;

const accessToken = Bun.env.ACCESS_TOKEN;
if (!accessToken) {
    // Without a token, any other program on this Mac could make requests on the owner's Claude plan
    throw new Error("ACCESS_TOKEN is not set. Copy .env.example to .env and fill it in.");
}

const expectedAuthorizationHash = sha256(`Bearer ${accessToken}`);

const routes: Record<string, RouteHandler> = {
    "POST /generate": generate,
    "POST /transcribe": transcribe,
};

// The Mac shell starts the server with stdin as a pipe and holds its write end. When the shell
// exits, even by kill -9, the pipe closes and the server ends too, so it never outlives the app.
// A terminal (`bun run dev`) gives a TTY and `bun test` imports this file, so neither exits here.
if (import.meta.main && isStdinPipe()) {
    exitWhenStdinCloses();
}

// Bun starts an HTTP server from a default export that has `fetch`
export default {
    // Only this Mac: the token keeps out other programs on it, this keeps out everything else
    hostname: "127.0.0.1",
    port: Number(Bun.env.PORT ?? 3000),
    // Bun closes a connection that is silent for 10 s, which would cancel every longer AI request
    idleTimeout: 0,
    fetch(request: Request): Response | Promise<Response> {
        if (!hasValidToken(request)) {
            const message = "Missing or wrong access token";
            return Response.json({ error: "unauthorized", message }, { status: 401 });
        }

        const { pathname } = new URL(request.url);
        const handler = routes[`${request.method} ${pathname}`];
        if (!handler) {
            const message = `No route for ${request.method} ${pathname}`;
            return Response.json({ error: "not_found", message }, { status: 404 });
        }

        return handler(request);
    },
};

function hasValidToken(request: Request): boolean {
    const authorization = request.headers.get("Authorization");
    if (authorization === null) {
        return false;
    }

    // timingSafeEqual throws on inputs of different length; hashing first makes them equal length
    return timingSafeEqual(sha256(authorization), expectedAuthorizationHash);
}

function sha256(text: string): Buffer {
    return new Bun.CryptoHasher("sha256").update(text).digest();
}

function isStdinPipe(): boolean {
    const stdin = fstatSync(0);

    // Bun's own spawn hands over a socket pair, Foundation's Process a pipe
    return stdin.isFIFO() || stdin.isSocket();
}

async function exitWhenStdinCloses(): Promise<void> {
    for await (const _ of Bun.stdin.stream()) {
        // The shell never writes; reading only waits for the end of the stream
    }

    console.error("stdin closed, exiting");
    process.exit(0);
}
