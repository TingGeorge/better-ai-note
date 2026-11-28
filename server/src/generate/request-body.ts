import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

import type { Model } from "./types.ts";

export type GenerateBody = {
    // May be empty: the user only pressed the AI button
    request: string;
    noteFolder: string;
    selectedIds: string[];
    // Base64 PNG; absent when the shell could not take one
    screenshot?: string;
    model: Model;
};

type ParsedBody =
    | {
          body: GenerateBody;
      }
    | {
          // Why the body was refused, for the bad_request answer
          problem: string;
      };

const MODELS: readonly string[] = ["haiku", "sonnet", "opus"] satisfies Model[];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Reads and checks the JSON body of POST /generate. */
export async function parseGenerateBody(request: Request): Promise<ParsedBody> {
    let json: unknown;
    try {
        json = await request.json();
    } catch (error) {
        return { problem: `The body is not JSON: ${error}` };
    }

    if (typeof json !== "object" || json === null || Array.isArray(json)) {
        return { problem: "The body must be a JSON object" };
    }

    const {
        request: text,
        noteFolder,
        selectedIds,
        screenshot,
        model,
    } = json as Record<string, unknown>;
    if (typeof text !== "string") {
        return { problem: "request must be a string (it may be empty)" };
    }

    if (typeof noteFolder !== "string" || !isAbsolute(noteFolder)) {
        return { problem: "noteFolder must be an absolute path" };
    }

    if (!(await isFolder(noteFolder))) {
        return { problem: `noteFolder is not an existing folder: ${noteFolder}` };
    }

    const isListOfIds =
        Array.isArray(selectedIds) && selectedIds.every((id) => typeof id === "string");
    if (!isListOfIds) {
        return { problem: "selectedIds must be an array of strings" };
    }

    const isBase64 = typeof screenshot === "string" && BASE64.test(screenshot);
    if (screenshot !== undefined && !isBase64) {
        return { problem: "screenshot must be a base64 string" };
    }

    // No default: the shell always sends the model the user chose
    if (typeof model !== "string" || !MODELS.includes(model)) {
        return {
            problem: `model must be one of ${MODELS.join(", ")}, not ${JSON.stringify(model)}`,
        };
    }

    return {
        body: {
            request: text,
            noteFolder,
            selectedIds,
            screenshot,
            model: model as Model,
        },
    };
}

async function isFolder(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isDirectory();
    } catch {
        // Missing or unreadable: either way there is no folder to keep the memory in
        return false;
    }
}
