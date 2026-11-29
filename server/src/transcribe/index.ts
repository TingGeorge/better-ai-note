// The transcribe module: one recording in, the user's words out.
// Design: docs/backend-architecture.html, section 5.
import { logAndAnswer } from "./respond.ts";
import { speechToText } from "./stt.ts";

// OpenAI's own upload limit for /audio/transcriptions
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const CANCELLED = "The request was cancelled";

/**
 * POST /transcribe: takes the multipart field `audio`, sends it to the user's speech-to-text
 * service and answers `{ text }` or `{ error, message }`, with one log line for every request.
 * The audio only lives in memory for this request.
 */
export async function transcribe(request: Request): Promise<Response> {
    const startedAt = Date.now();
    const baseUrl = Bun.env.STT_BASE_URL;
    const apiKey = Bun.env.STT_API_KEY;
    const model = Bun.env.STT_MODEL;
    const failed = { text: "", model: model ?? "", startedAt };

    // No defaults: all three come from the user's Settings, through the shell
    if (!baseUrl || !apiKey || !model) {
        const settings = { STT_BASE_URL: baseUrl, STT_API_KEY: apiKey, STT_MODEL: model };
        const missing = Object.entries(settings).filter(([, value]) => !value);
        const names = missing.map(([name]) => name).join(", ");
        const message = `Speech to text is not set up: ${names} missing`;
        return logAndAnswer({ ...failed, outcome: "stt_not_configured", message });
    }

    // formData()'s own type: undici's FormData, which tsc will not take as the global one
    let form: Awaited<ReturnType<Request["formData"]>>;
    try {
        form = await request.formData();
    } catch (error) {
        // The client hung up during the upload
        if (request.signal.aborted) {
            return logAndAnswer({ ...failed, outcome: "cancelled", message: CANCELLED });
        }

        const message = `The body is not multipart/form-data: ${error}`;
        return logAndAnswer({ ...failed, outcome: "bad_request", message });
    }

    // Bun hands a part with filename="" over as a File whose name is undefined, despite its type
    const audio = form.get("audio");
    const isNamedFile = audio instanceof File && Boolean(audio.name);
    if (!isNamedFile) {
        const message = "audio must be a file part with a file name such as recording.m4a";
        return logAndAnswer({ ...failed, outcome: "bad_request", message });
    }

    if (audio.size === 0) {
        return logAndAnswer({ ...failed, outcome: "bad_request", message: "audio is empty" });
    }

    // ponytail: the whole body is read into memory before this check; Bun.serve's default 128 MB
    // body limit bounds it. A larger body gets Bun's bare 413: no JSON and no log line.
    if (audio.size > MAX_AUDIO_BYTES) {
        const message = `audio is ${audio.size} bytes; the limit is ${MAX_AUDIO_BYTES} (25 MB)`;
        return logAndAnswer({ ...failed, outcome: "bad_request", message });
    }

    const result = await speechToText(audio, { baseUrl, apiKey, model }, request.signal);
    if ("problem" in result) {
        // A client that hangs up aborts the call to the service, which then looks like its failure
        if (request.signal.aborted) {
            return logAndAnswer({ ...failed, outcome: "cancelled", message: CANCELLED });
        }

        return logAndAnswer({ ...failed, outcome: "stt_failed", message: result.problem });
    }

    // An empty text is a success: the recording held no speech
    return logAndAnswer({ outcome: "done", text: result.text, message: "", model, startedAt });
}
