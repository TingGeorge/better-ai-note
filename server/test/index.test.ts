import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ACCESS_TOKEN = "test-token";

// The route test reaches /generate, which logs every request: keep that line out of a real log
const logDir = mkdtempSync(join(tmpdir(), "invic-index-test-"));
const originalLogDir = Bun.env.LOG_DIR;
Bun.env.LOG_DIR = logDir;

afterAll(() => {
    // Assigning undefined would store the string "undefined"
    if (originalLogDir === undefined) {
        delete Bun.env.LOG_DIR;
    } else {
        Bun.env.LOG_DIR = originalLogDir;
    }

    rmSync(logDir, { recursive: true, force: true });
});

// Set before importing the server: it reads the token once at load time
Bun.env.ACCESS_TOKEN = ACCESS_TOKEN;
const { default: server } = await import("../src/index.ts");

test("rejects_request_without_token", async () => {
    const request = new Request("http://localhost/generate", { method: "POST" });

    const response = await server.fetch(request);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
        error: "unauthorized",
        message: "Missing or wrong access token",
    });
});

test("rejects_request_with_wrong_token", async () => {
    const request = postWithToken("/generate", "wrong-token-of-another-length");

    const response = await server.fetch(request);

    expect(response.status).toBe(401);
});

test("passes_request_with_right_token_to_its_route", async () => {
    const request = postWithToken("/generate", ACCESS_TOKEN);

    const response = await server.fetch(request);

    // Neither the token check (401) nor the router (404) answered, so the generate module did
    expect(response.status).not.toBe(401);
    expect(response.status).not.toBe(404);
});

test("answers_404_for_unknown_route", async () => {
    const request = postWithToken("/unknown", ACCESS_TOKEN);

    const response = await server.fetch(request);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
        error: "not_found",
        message: "No route for POST /unknown",
    });
});

test("refuses_to_start_with_empty_token", () => {
    const serverProcess = Bun.spawnSync({
        cmd: ["bun", `${import.meta.dir}/../src/index.ts`],
        env: { ...Bun.env, ACCESS_TOKEN: "" },
    });

    expect(serverProcess.exitCode).not.toBe(0);
    expect(serverProcess.stderr.toString()).toContain("ACCESS_TOKEN is not set");
});

test("binds_only_to_127_0_0_1", () => {
    expect(server.hostname).toBe("127.0.0.1");
});

test("listens_on_127_0_0_1_and_exits_when_stdin_closes", async () => {
    const port = freePort();
    const serverProcess = Bun.spawn({
        cmd: ["bun", `${import.meta.dir}/../src/index.ts`],
        env: { ...Bun.env, ACCESS_TOKEN, PORT: String(port) },
        stdin: "pipe",
        stderr: "ignore",
    });

    const status = await statusOnceListening(`http://127.0.0.1:${port}/generate`);
    serverProcess.stdin.end();
    const exitCode = await Promise.race([
        serverProcess.exited,
        Bun.sleep(3000).then(() => "still running"),
    ]);
    serverProcess.kill();

    expect(status).toBe(401);
    expect(exitCode).toBe(0);
});

function freePort(): number {
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = Number(probe.url.port);
    probe.stop(true);
    return port;
}

async function statusOnceListening(url: string): Promise<number> {
    for (let attempt = 0; attempt < 50; attempt++) {
        try {
            const response = await fetch(url, { method: "POST" });
            return response.status;
        } catch {
            // Not listening yet
            await Bun.sleep(100);
        }
    }

    throw new Error(`Server never answered at ${url}`);
}

function postWithToken(path: string, token: string): Request {
    return new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
    });
}
