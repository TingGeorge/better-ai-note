// The six canvas tools. Descriptions and input formats are ported from the earlier Swift
// excalidraw-mcp (now removed), where they were tested with the model.
// Schemas stay loose on purpose: the app validates and returns readable errors.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { callApp } from "./app-socket.ts";

type CallToolResult = Awaited<ReturnType<Parameters<typeof tool>[3]>>;

type ExportedImage = {
    base64?: string;
    width?: number;
    height?: number;
};

// Written for the agent inside Invic, which works alone until it replies (see prompts/rules.txt);
// fixed text, like the system prompt, so the prompt cache keeps hitting
export const SERVER_INSTRUCTIONS =
    "Reads and changes the canvas of the note the user has open in Invic. You cannot open, save or " +
    "export files. Typical flow: get_scene -> add_mermaid (quickest for flowcharts) or add_elements " +
    "-> render_image to look at the result -> update_elements / delete_elements to fix it. If a tool " +
    "says that no drawing is open, stop and say so in your reply.";

// Images the model sees are stored in the note's memory and sent again on every later request,
// so one the API refuses would break the note's memory for good. Assumed from Anthropic's vision
// docs (not verified here): at most 8000 px a side, but 2000 px once a request holds more than 20
// images (a long note does), and 5 MB per image.
const MAX_IMAGE_SIDE = 2000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SCALE = 2;

const ELEMENT_TYPES = [
    "rectangle",
    "ellipse",
    "diamond",
    "text",
    "arrow",
    "line",
    "frame",
] as const;

// looseObject everywhere: style fields are not listed, and unknown fields must reach the app
const ELEMENT = z.looseObject({
    type: z.enum(ELEMENT_TYPES),
    id: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    text: z.string().optional(),
    label: z
        .looseObject({
            text: z.string(),
            fontSize: z.number().optional(),
        })
        .optional(),
    start: z.looseObject({ id: z.string().optional() }).optional(),
    end: z.looseObject({ id: z.string().optional() }).optional(),
    points: z.array(z.array(z.number())).optional(),
});

const GET_SCENE =
    "Describe what is on the Excalidraw canvas: every element, back to front (z-order), in the form " +
    "add_elements takes: id, type, position (x, y), size, text, label (on the shape or arrow " +
    "itself), the style fields that are not the default, arrow ends (start/end: {id}), frameId; plus " +
    "the overall bounds, the ids the user currently has selected, the path of the open file and " +
    "dirty (the live canvas has changes its file gets within seconds). label.id is for copying: arrows, frames and " +
    "updates take the shape's id. image, freedraw, embeddable and magicframe elements are listed " +
    "but add_elements can't make them. " +
    "Call it before editing, to find free space for new elements, and to see what the user selected.";

const ADD_ELEMENTS =
    "Add elements to the canvas. Coordinates are canvas pixels (x to the right, y down; x, y is the " +
    "top-left corner); use get_scene's `bounds` to place new things next to existing ones instead " +
    "of on top of them.\n" +
    "\n" +
    "Each element:\n" +
    "- type: rectangle | ellipse | diamond | text | arrow | line | frame\n" +
    "- id: optional; set one when you will connect arrows to it or edit it later. Must be " +
    "unique.\n" +
    "- Shapes: x, y, width, height (default 100x100; a label that doesn't fit makes the shape " +
    "taller). label: {text, fontSize?} puts centred text inside.\n" +
    "- text: x, y, text, fontSize (default 20). Use \\n for line breaks.\n" +
    '- arrow connecting two elements: {type: "arrow", start: {id}, end: {id}, label?: {text}}. ' +
    "The ids may be elements in this same call or already on the canvas. It is routed edge to " +
    "edge automatically and stays attached when the shapes move. Don't give x/y/points for " +
    "these.\n" +
    "- free arrow or line: x, y and points [[0,0],[dx1,dy1],...] relative to x, y.\n" +
    '- frame: {type: "frame", children: [ids], name} groups elements visually; the children may ' +
    "be new or already on the canvas.\n" +
    '- Style (any element): strokeColor, backgroundColor (hex, e.g. stroke "#1e1e1e"; fills ' +
    '"#a5d8ff" blue, "#b2f2bb" green, "#ffec99" yellow, "#ffc9c9" red, "#d0bfff" violet, ' +
    '"#e9ecef" grey), fillStyle ("solid" | "hachure" | "cross-hatch"), strokeWidth (1 | 2 | 4), ' +
    'strokeStyle ("solid" | "dashed" | "dotted"), roughness (0 neat, 1 hand-drawn (default), 2 ' +
    'sketchy), opacity (0-100), roundness ({"type": 3} rounds corners), fontFamily (1 hand-drawn ' +
    "(default; also has hand-drawn Chinese/Japanese), 2 normal, 3 code), startArrowhead / " +
    'endArrowhead ("arrow" | "triangle" | "bar" | "dot" | null).\n' +
    "\n" +
    "Example: " +
    '[{"type":"rectangle","id":"api","x":0,"y":0,"width":180,"height":70,"label":{"text":"API"},' +
    '"backgroundColor":"#a5d8ff","fillStyle":"solid"},' +
    '{"type":"rectangle","id":"db","x":320,"y":0,"width":180,"height":70,"label":{"text":"Database"}},' +
    '{"type":"arrow","start":{"id":"api"},"end":{"id":"db"},"label":{"text":"SQL"}}]\n' +
    "\n" +
    "Returns the created elements with their ids and final sizes.";

const ADD_MERMAID =
    "Turn Mermaid syntax into editable Excalidraw shapes and arrows. Usually the fastest way to draw " +
    "a flowchart; the layout is done for you. Flowcharts, sequence diagrams and class diagrams become " +
    "native shapes; other Mermaid diagram types are inserted as a picture. The diagram is placed to " +
    "the right of what is already on the canvas. Example: " +
    '"flowchart LR\\n  A[Browser] --> B(API)\\n  B --> C[(Postgres)]\\n  B -->|cache| D{{Redis}}"';

const UPDATE_ELEMENTS =
    "Change existing elements by id. Supported fields: x, y (move), width, height, text (the text of " +
    "a text element, or the label of a shape/arrow), label ({text?, fontSize?, fontFamily?, " +
    "strokeColor?, opacity?, textAlign?, verticalAlign?}: the label's text and style), fontSize, " +
    "fontFamily, strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, " +
    "roundness, angle (radians), points (arrows/lines), start / end (arrows: {id} attaches that end, " +
    "null detaches it), startArrowhead, endArrowhead, link, locked, groupIds, name (frames), frameId " +
    "(a frame's id, or null). text on a shape or arrow with no label adds a centred label that moves " +
    "with it. Labels move with their shape, attached arrows are re-routed, and moving a frame moves " +
    "what is in it. Example: " +
    '[{"id":"api","x":0,"y":200,"backgroundColor":"#b2f2bb"},{"id":"db","text":"Postgres"}]';

const DELETE_ELEMENTS =
    "Delete elements by id. A shape's label is deleted with it; arrows attached to it are kept but " +
    "detached; what is in a deleted frame is kept. The user can undo with ⌘Z.";

const RENDER_IMAGE =
    "Render the drawing (or only some elements) as a PNG and return it to you, so you can check what " +
    "you drew: layout, overlaps, readability. Nothing is written to disk.";

export const canvasTools = [
    tool(
        "get_scene",
        GET_SCENE,
        {
            include_elements: z
                .boolean()
                .optional()
                .describe(
                    "Set false to get only the summary (counts, bounds, selection, file). Default true.",
                ),
        },
        (args, extra) => appTextResult("get_scene", args, extra),
        { annotations: { title: "Read the canvas", readOnlyHint: true, openWorldHint: false } },
    ),
    tool(
        "add_elements",
        ADD_ELEMENTS,
        {
            elements: z.array(ELEMENT).min(1),
        },
        (args, extra) => appTextResult("add_elements", args, extra),
        {
            annotations: {
                title: "Draw shapes, text and arrows",
                readOnlyHint: false,
                destructiveHint: false,
                openWorldHint: false,
            },
        },
    ),
    tool(
        "add_mermaid",
        ADD_MERMAID,
        {
            definition: z.string().describe("Mermaid source."),
            font_size: z
                .number()
                .optional()
                .describe("Font size of the text in pixels. Default 16."),
        },
        (args, extra) => appTextResult("add_mermaid", args, extra),
        {
            annotations: {
                title: "Draw a Mermaid diagram",
                readOnlyHint: false,
                destructiveHint: false,
                openWorldHint: false,
            },
        },
    ),
    tool(
        "update_elements",
        UPDATE_ELEMENTS,
        { updates: z.array(z.looseObject({ id: z.string() })).min(1) },
        (args, extra) => appTextResult("update_elements", args, extra),
        {
            annotations: {
                title: "Edit elements",
                readOnlyHint: false,
                destructiveHint: false,
                openWorldHint: false,
            },
        },
    ),
    tool(
        "delete_elements",
        DELETE_ELEMENTS,
        { ids: z.array(z.string()).min(1) },
        (args, extra) => appTextResult("delete_elements", args, extra),
        {
            annotations: {
                title: "Delete elements",
                readOnlyHint: false,
                destructiveHint: true,
                openWorldHint: false,
            },
        },
    ),
    tool(
        "render_image",
        RENDER_IMAGE,
        {
            element_ids: z
                .array(z.string())
                .optional()
                .describe("Export only these elements (labels included). Default: everything."),
            scale: z
                .number()
                .positive()
                .max(MAX_SCALE)
                .optional()
                .describe(
                    `Pixel density, at most ${MAX_SCALE}. Default 1. ` +
                        `The image is never larger than ${MAX_IMAGE_SIDE} px a side.`,
                ),
            background: z
                .boolean()
                .optional()
                .describe(
                    "Include the canvas background colour. Default true (false = transparent).",
                ),
            dark_mode: z
                .boolean()
                .optional()
                .describe("Render with the dark theme. Default false."),
            padding: z
                .number()
                .optional()
                .describe("Margin around the drawing in pixels. Default 20."),
        },
        renderImage,
        { annotations: { title: "Look at the drawing", readOnlyHint: true, openWorldHint: false } },
    ),
];

/** Calls the app method of the same name and gives its result to the model as JSON text. */
async function appTextResult(
    method: string,
    args: object,
    extra: unknown,
): Promise<CallToolResult> {
    try {
        const result = await callApp(method, args, signalOf(extra));
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
        return errorResult(error);
    }
}

/** The app's export_image, returned to the model as image content so it can look at it. */
async function renderImage(args: object, extra: unknown): Promise<CallToolResult> {
    try {
        // max_size: the app scales the image down until its longest side fits
        const params = { scale: 1, ...args, max_size: MAX_IMAGE_SIDE, format: "png" };
        const image = (await callApp("export_image", params, signalOf(extra))) as ExportedImage;
        if (!image.base64) {
            throw new Error("the app returned no image data");
        }

        const bytes = (image.base64.length * 3) / 4;
        if (bytes > MAX_IMAGE_BYTES) {
            throw new Error(
                `the image is ${Math.round(bytes / 1024)} KB, over the ${MAX_IMAGE_BYTES / 1024} KB limit: ` +
                    "render fewer elements (element_ids) or a lower scale",
            );
        }

        return {
            content: [
                { type: "image", data: image.base64, mimeType: "image/png" },
                { type: "text", text: `PNG ${image.width}x${image.height} px` },
            ],
        };
    } catch (error) {
        return errorResult(error);
    }
}

// The SDK types `extra` as unknown; it is the MCP RequestHandlerExtra, whose signal fires on cancel
function signalOf(extra: unknown): AbortSignal | undefined {
    return (extra as { signal?: AbortSignal }).signal;
}

// Failures go back to the model in-band (isError), as the Swift server did, so it can react
function errorResult(error: unknown): CallToolResult {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
}
