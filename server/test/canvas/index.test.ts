// The canvas tools through a real MCP client, first against a stub app (socket behaviour, no
// browser), then against web/test/fake-app.mjs (the real page in headless Chromium).
// The fake app needs web/dist (cd web && bun run build) and Chromium: Playwright's own
// (bunx playwright-core install chromium-headless-shell) or PW_CHROMIUM=<path to Chrome>.
// Tests in a file run in order and share the one socket connection, like the server does.
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Socket, UnixSocketListener } from "bun";
import { callApp } from "../../src/canvas/app-socket.ts";
import {
    CANVAS_TOOL_NAMES,
    createCanvasMcpServer,
    showOrganizingMemory,
} from "../../src/canvas/index.ts";

const FAKE_APP = new URL("../../../web/test/fake-app.mjs", import.meta.url).pathname;
const WEB_DIST_PAGE = new URL("../../../web/dist/index.html", import.meta.url).pathname;
const EMPTY_SCENE =
    '{"type":"excalidraw","version":2,"source":"Invic","elements":[],"appState":{},"files":{}}';

// Short on purpose: the socket path must fit macOS's 104 bytes
const home = mkdtempSync("/tmp/canvas-");
const originalInvicHome = Bun.env.INVIC_HOME;

afterAll(() => {
    // Assigning undefined would store the string "undefined"
    if (originalInvicHome === undefined) {
        delete Bun.env.INVIC_HOME;
    } else {
        Bun.env.INVIC_HOME = originalInvicHome;
    }

    rmSync(home, { recursive: true, force: true });
});

// The first two bytes of "中": a character the connection cuts in half
const HALF_A_CHARACTER = new Uint8Array([0xe4, 0xb8]);

/**
 * Stands in for the app: answers every call with its method name, except "hang" (no answer),
 * "garbage" (a line that is not JSON, then the answer) and "cut" (half a character, then it
 * closes the connection). `leaveUnanswered` names a method whose first call gets no answer.
 */
function startStubApp(leaveUnanswered?: string) {
    const received: string[] = [];
    const receivedParams: unknown[] = [];
    const stats = { opens: 0 };
    const listener: UnixSocketListener<undefined> = Bun.listen({
        unix: `${home}/bridge.sock`,
        socket: {
            open() {
                stats.opens += 1;
            },
            data(socket: Socket, chunk: Buffer) {
                // ponytail: assumes whole lines per chunk, true for the few small requests sent here
                for (const line of chunk.toString().split("\n").filter(Boolean)) {
                    const { id, method, params } = JSON.parse(line) as {
                        id: number;
                        method: string;
                        params: unknown;
                    };
                    received.push(method);
                    receivedParams.push(params);
                    const isFirst = received.indexOf(method) === received.length - 1;
                    const isFirstOfIgnored = method === leaveUnanswered && isFirst;
                    if (method === "hang" || isFirstOfIgnored) {
                        continue;
                    }

                    if (method === "cut") {
                        socket.write(HALF_A_CHARACTER);
                        socket.end();
                        continue;
                    }

                    if (method === "garbage") {
                        socket.write("{this is not json\n");
                    }

                    socket.write(`${JSON.stringify({ id, ok: true, result: { method } })}\n`);
                }
            },
        },
    });

    // Like the app quitting; the pause lets the server's side see the connection close
    async function stop() {
        listener.stop(true);
        await Bun.sleep(50);
    }

    return { received, receivedParams, stats, stop };
}

async function connectClient(): Promise<Client> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createCanvasMcpServer().instance.connect(serverSide);
    const client = new Client({ name: "canvas-test", version: "1.0.0" });
    await client.connect(clientSide);
    return client;
}

async function callTool(client: Client, name: string, args: object = {}): Promise<CallToolResult> {
    return (await client.callTool({ name, arguments: { ...args } })) as CallToolResult;
}

function textOf(result: CallToolResult): string {
    return result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** An element as get_scene lists it, with the fields the round trip test renames. */
type Listed = {
    id: string;
    x: number;
    angle?: number;
    label?: { id: string };
    start?: { id: string };
    end?: { id: string };
    frameId?: string;
    arrowIds?: string[];
    points?: number[][];
    width?: number;
    height?: number;
};

/** Numbers to one decimal, as get_scene rounds them: 0.1 + 1000 is not always 1000.1 in floats. */
function roundedTo1(value: unknown): unknown {
    return JSON.parse(
        JSON.stringify(value, (_key, field) => {
            return typeof field === "number" ? Math.round(field * 10) / 10 : field;
        }),
    );
}

async function waitFor(condition: () => boolean) {
    while (!condition()) {
        await Bun.sleep(10);
    }
}

describe("socket layer, against a stub app", () => {
    test("rejects_a_socket_path_over_the_macos_limit", async () => {
        Bun.env.INVIC_HOME = `/tmp/${"x".repeat(100)}`;

        const error = await callApp("ping", {}, undefined).catch((thrown: Error) => thrown);
        Bun.env.INVIC_HOME = home;

        expect(String(error)).toContain("over the macOS limit of 103");
    });

    test("says_the_app_is_not_running_when_nobody_listens", async () => {
        const call = callApp("ping", {}, undefined);

        await expect(call).rejects.toThrow("The Invic app is not running");
    });

    test("lists_exactly_the_six_canvas_tools", async () => {
        const client = await connectClient();

        const { tools } = await client.listTools();

        const names = tools.map((listed) => `mcp__canvas__${listed.name}`).sort();
        expect(names).toEqual([...CANVAS_TOOL_NAMES].sort());
        expect(names).toEqual([
            "mcp__canvas__add_elements",
            "mcp__canvas__add_mermaid",
            "mcp__canvas__delete_elements",
            "mcp__canvas__get_scene",
            "mcp__canvas__render_image",
            "mcp__canvas__update_elements",
        ]);
        await client.close();
    });

    test("add_elements_and_add_mermaid_have_no_zoom_to_fit", async () => {
        const client = await connectClient();

        const { tools } = await client.listTools();

        for (const name of ["add_elements", "add_mermaid"]) {
            const properties = tools.find((listed) => listed.name === name)?.inputSchema.properties;
            expect(properties).toBeDefined();
            expect(Object.keys(properties as object)).not.toContain("zoom_to_fit");
        }
        await client.close();
    });

    test("two_server_objects_share_one_connection", async () => {
        const app = startStubApp();
        const first = await connectClient();
        const second = await connectClient();

        const results = await Promise.all([
            callTool(first, "get_scene"),
            callTool(second, "get_scene"),
        ]);
        await first.close();
        await second.close();
        await app.stop();

        expect(results.map(textOf)).toEqual(['{"method":"get_scene"}', '{"method":"get_scene"}']);
        expect(app.stats.opens).toBe(1);
    });

    test("reconnects_after_the_app_restarts", async () => {
        const app = startStubApp();
        await callApp("ping", {}, undefined);
        await app.stop();

        const restarted = startStubApp();
        const result = await callApp("ping", {}, undefined);
        await restarted.stop();

        expect(result).toEqual({ method: "ping" });
        expect(restarted.stats.opens).toBe(1);
    });

    test("skips_a_reply_line_that_is_not_json_and_keeps_reading", async () => {
        const app = startStubApp();
        const stderr = spyOn(console, "error").mockImplementation(() => {});

        const answered = await callApp("garbage", {}, undefined);
        const next = await callApp("ping", {}, undefined);
        const printed = stderr.mock.calls.map((call) => String(call[0]));
        stderr.mockRestore();
        await app.stop();

        expect(answered).toEqual({ method: "garbage" });
        expect(next).toEqual({ method: "ping" });
        expect(printed).toHaveLength(1);
        expect(printed[0]).toContain("not JSON");
    });

    test("a_character_cut_by_a_disconnect_does_not_spoil_the_next_connection", async () => {
        const app = startStubApp();
        const cut = await callApp("cut", {}, undefined).catch((thrown: Error) => thrown);
        await app.stop();

        const restarted = startStubApp();
        const result = await callApp("ping", {}, undefined);
        await restarted.stop();

        expect(String(cut)).toContain("the Invic app closed the connection");
        expect(result).toEqual({ method: "ping" });
    });

    test("stops_waiting_when_cancelled_after_the_request_was_sent", async () => {
        const app = startStubApp();
        const abort = new AbortController();
        const call = callApp("hang", {}, abort.signal);
        await waitFor(() => app.received.includes("hang"));

        abort.abort();
        const error = await call.catch((thrown: Error) => thrown);
        await app.stop();

        expect(String(error)).toContain("cancelled while waiting");
    });

    test("fails_a_waiting_call_when_the_app_closes_mid_call", async () => {
        const app = startStubApp();
        const failed = callApp("hang", {}, undefined).catch((thrown: Error) => thrown);
        await waitFor(() => app.received.includes("hang"));

        await app.stop();
        const error = await failed;

        expect(String(error)).toContain("the Invic app closed the connection");
    });

    test("tells_the_page_about_the_memory_in_order_and_only_prints_when_the_app_is_gone", async () => {
        const stderr = spyOn(console, "error").mockImplementation(() => {});
        showOrganizingMemory(true);
        await waitFor(() => stderr.mock.calls.length === 1);
        const app = startStubApp();

        showOrganizingMemory(true);
        showOrganizingMemory(false);
        await waitFor(() => app.received.length === 2);
        const printed = String(stderr.mock.calls[0]?.[0]);
        stderr.mockRestore();
        await app.stop();

        expect(printed).toContain("The Invic app is not running");
        expect(app.received).toEqual(["memory_status", "memory_status"]);
        expect(app.receivedParams).toEqual([{ organizing: true }, { organizing: false }]);
    });

    test("a_status_message_the_app_never_answers_does_not_hold_up_later_ones", async () => {
        const app = startStubApp("memory_status");
        const stderr = spyOn(console, "error").mockImplementation(() => {});

        showOrganizingMemory(true);
        showOrganizingMemory(false);
        showOrganizingMemory(true);
        await waitFor(() => app.received.length === 3);
        const printed = stderr.mock.calls.map((call) => String(call[0]));
        stderr.mockRestore();
        await app.stop();

        expect(app.receivedParams).toEqual([
            { organizing: true },
            { organizing: false },
            { organizing: true },
        ]);
        expect(printed).toHaveLength(1);
        expect(printed[0]).toContain("organizing=true");
    });

    test("a_tool_cancelled_before_it_runs_never_reaches_the_app", async () => {
        const app = startStubApp();
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await createCanvasMcpServer().instance.connect(serverSide);
        await clientSide.start();

        // The cancel arrives right behind the call, so extra.signal is aborted before the tool runs
        const elements = [{ type: "text", text: "too late" }];
        const toolCall = { name: "add_elements", arguments: { elements } };
        void clientSide.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: toolCall });
        void clientSide.send({
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId: 1 },
        });
        await Bun.sleep(100);
        // One connection keeps the order: once this answer is back, anything sent before has arrived
        await callApp("ping", {}, undefined);
        await clientSide.close();
        await app.stop();

        expect(app.received).toEqual(["ping"]);
    });
});

describe("tools, against the fake app", () => {
    let fake: { openFile: (path: string) => Promise<void>; close: () => Promise<void> };
    let client: Client;

    beforeAll(async () => {
        if (!existsSync(WEB_DIST_PAGE)) {
            throw new Error(`${WEB_DIST_PAGE} is missing: run cd web && bun run build first`);
        }

        const { startFakeApp } = await import(FAKE_APP);
        fake = await startFakeApp(home);
        client = await connectClient();
    });

    afterAll(async () => {
        await client.close();
        await fake.close();
    });

    async function sceneElements(): Promise<Listed[]> {
        const scene = JSON.parse(textOf(await callTool(client, "get_scene"))) as {
            elements: Listed[];
        };
        return scene.elements;
    }

    test("passes_the_apps_own_error_when_no_drawing_is_open", async () => {
        const result = await callTool(client, "get_scene");

        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("No drawing is open in Invic");

        // The user opens a drawing; the tests below draw in it
        const file = `${home}/drawing.excalidraw`;
        writeFileSync(file, EMPTY_SCENE);
        await fake.openFile(file);
    });

    test("round_trips_chinese_text_large_enough_to_need_drain", async () => {
        // About 290 kB of UTF-8: many partial writes, and characters split across chunks
        const longText = "中文測試，一二三四五。\n".repeat(8000);
        const element = { type: "text", id: "long", x: 0, y: 0, text: longText };

        const added = await callTool(client, "add_elements", { elements: [element] });
        const scene = JSON.parse(textOf(await callTool(client, "get_scene"))) as {
            elements: { id: string; text?: string }[];
        };

        expect(added.isError).toBeFalsy();
        const readBack = scene.elements.find((drawn) => drawn.id === "long")?.text;
        expect(readBack === longText).toBe(true);
    }, 30_000);

    test("update_mermaid_and_delete_reach_the_app", async () => {
        const updated = await callTool(client, "update_elements", {
            updates: [{ id: "long", text: "改好了" }],
        });
        const mermaid = await callTool(client, "add_mermaid", {
            definition: "flowchart LR\n  A --> B",
        });
        const deleted = await callTool(client, "delete_elements", { ids: ["long"] });
        const scene = textOf(await callTool(client, "get_scene"));

        expect(textOf(updated)).toContain("改好了");
        expect(mermaid.isError).toBeFalsy();
        expect(deleted.isError).toBeFalsy();
        expect(scene).not.toContain('"id":"long"');
    });

    test("get_scene_output_given_back_to_add_elements_draws_the_same_elements", async () => {
        const originals = [
            {
                type: "rectangle",
                id: "rt-box",
                x: 0,
                y: 3000,
                width: 160,
                height: 80,
                backgroundColor: "#ffec99",
                fillStyle: "cross-hatch",
                strokeStyle: "dotted",
                roughness: 2,
                roundness: { type: 3 },
                label: { text: "Box", fontSize: 24, strokeColor: "#e03131", textAlign: "left" },
            },
            {
                type: "ellipse",
                id: "rt-ring",
                x: 300,
                y: 3000,
                width: 120,
                height: 80,
                angle: 0.5236,
                strokeWidth: 1,
                opacity: 60,
            },
            {
                type: "text",
                id: "rt-note",
                x: 0,
                y: 3200,
                text: "centred",
                textAlign: "center",
                fontSize: 28,
                fontFamily: 3,
            },
            {
                type: "arrow",
                id: "rt-link",
                start: { id: "rt-box" },
                end: { id: "rt-ring" },
                label: { text: "to" },
                startArrowhead: "bar",
                strokeColor: "#1971c2",
            },
            {
                type: "line",
                id: "rt-line",
                x: 0,
                y: 3300,
                points: [
                    [0, 0],
                    [100, 40],
                    [200, 0],
                ],
            },
            { type: "frame", id: "rt-frame", children: ["rt-box", "rt-ring"], name: "Pair" },
        ];
        await callTool(client, "add_elements", { elements: originals });
        const listed = (await sceneElements()).filter((drawn) => drawn.id.startsWith("rt-"));

        // The copy: new ids (the labels' too) and 1000 px to the right; everything else as listed
        const copyOf = (id: string) => `copy-${id}`;
        const copies = listed.map((drawn) => {
            const copy: Listed = { ...drawn, id: copyOf(drawn.id), x: drawn.x + 1000 };
            if (drawn.label) {
                copy.label = { ...drawn.label, id: copyOf(drawn.label.id) };
            }
            for (const end of ["start", "end"] as const) {
                if (drawn[end]) {
                    copy[end] = { id: copyOf(drawn[end].id) };
                }
            }
            if (drawn.frameId) {
                copy.frameId = copyOf(drawn.frameId);
            }
            if (drawn.arrowIds) {
                copy.arrowIds = drawn.arrowIds.map(copyOf);
            }
            return copy;
        });
        const added = await callTool(client, "add_elements", { elements: copies });
        const relisted = (await sceneElements()).filter((drawn) => drawn.id.startsWith("copy-"));

        expect(added.isError).toBeFalsy();
        expect(listed.map((drawn) => drawn.id).sort()).toEqual(
            originals.map((original) => original.id).sort(),
        );
        expect(listed.find((drawn) => drawn.id === "rt-ring")?.angle).toBeCloseTo(0.5236, 4);
        // Measured in the code font, not in a fallback while the font was still unloaded (the copy
        // would then be measured in whichever font had loaded by then): Cascadia is monospaced, each
        // character 1200/2048 of the font size wide (within 4 px: glyph advances round differently;
        // the fallback gives 82.4)
        const codeFontWidth = "centred".length * 28 * (1200 / 2048);
        const noteWidth = listed.find((drawn) => drawn.id === "rt-note")?.width ?? 0;
        expect(Math.abs(noteWidth - codeFontWidth)).toBeLessThanOrEqual(4);
        // Excalidraw's conversion moves the ends of every arrow by 0.5 px (bindLinearElementToElement
        // runs even without start/end), so arrow geometry is compared to within 1 px
        const withoutLineGeometry = (drawn: Listed) => {
            if (!drawn.points) {
                return drawn;
            }

            const { points, width, height, ...rest } = drawn;
            return rest;
        };
        expect(roundedTo1(relisted.map(withoutLineGeometry))).toEqual(
            roundedTo1(copies.map(withoutLineGeometry)),
        );
        for (const [index, copy] of copies.entries()) {
            const drawnPoints = (relisted[index]?.points ?? []).flat();
            const askedPoints = (copy.points ?? []).flat();
            expect(drawnPoints.length).toBe(askedPoints.length);
            for (const [i, value] of drawnPoints.entries()) {
                expect(Math.abs(value - (askedPoints[i] ?? NaN))).toBeLessThan(1);
            }
        }
    });

    test("render_image_gives_the_model_a_png", async () => {
        const result = await callTool(client, "render_image");

        const image = result.content[0];
        expect(image?.type).toBe("image");
        if (image?.type !== "image") {
            return;
        }

        expect(image.mimeType).toBe("image/png");
        const pngMagic = Buffer.from(image.data, "base64").subarray(1, 4).toString();
        expect(pngMagic).toBe("PNG");
    });

    test("render_image_keeps_a_wide_drawing_within_2000_px_and_refuses_a_large_scale", async () => {
        const wide = { type: "rectangle", id: "wide", x: 0, y: 0, width: 5000, height: 100 };
        await callTool(client, "add_elements", { elements: [wide] });

        const rendered = await callTool(client, "render_image", { element_ids: ["wide"] });
        const tooSharp = await callTool(client, "render_image", { scale: 3 });

        const [width, height] = (textOf(rendered).match(/PNG (\d+)x(\d+)/) ?? [])
            .slice(1)
            .map(Number);
        expect(Math.max(width ?? Infinity, height ?? Infinity)).toBeLessThanOrEqual(2000);
        expect(tooSharp.isError).toBe(true);
    });
});
