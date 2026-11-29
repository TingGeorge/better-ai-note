// The only file that talks to the speech-to-text API

type SttSettings = {
    baseUrl: string;
    apiKey: string;
    model: string;
};

type SttResult =
    | {
          text: string;
      }
    | {
          // What went wrong, for the stt_failed answer; the key is taken out of it
          problem: string;
      };

// Enough of an error body to see what the service disliked
const MAX_ERROR_CHARS = 500;

/**
 * Sends the recording to `{baseUrl}/audio/transcriptions` in OpenAI's format (multipart with
 * `file` and `model`, bearer key) and returns the text. A disconnecting client aborts it.
 */
export async function speechToText(
    audio: File,
    settings: SttSettings,
    signal: AbortSignal,
): Promise<SttResult> {
    // The service tells the audio format from the file name's extension, so the name goes along
    const form = new FormData();
    form.set("file", audio, audio.name);
    form.set("model", settings.model);

    const url = buildTranscriptionsUrl(settings.baseUrl);
    // Only the host goes into messages: a base URL may carry a user name and password
    const service = `The speech-to-text service at ${URL.parse(url)?.host ?? "STT_BASE_URL"}`;

    // No Content-Type header: fetch writes it with the multipart boundary
    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { Authorization: `Bearer ${settings.apiKey}` },
            body: form,
            signal,
        });
    } catch (error) {
        // Bun's error for a key it cannot send as a header quotes the whole header
        return {
            problem: withoutKey(`${service} failed before it answered: ${error}`, settings.apiKey),
        };
    }

    let body: string;
    try {
        body = await response.text();
    } catch (error) {
        const problem = `${service} answered HTTP ${response.status}, then its body broke off: ${error}`;
        return { problem: withoutKey(problem, settings.apiKey) };
    }

    if (!response.ok) {
        // Some services echo the key they were given in their error message
        const detail = withoutKey(body, settings.apiKey).slice(0, MAX_ERROR_CHARS);
        return { problem: `${service} answered HTTP ${response.status}: ${detail}` };
    }

    let json: unknown;
    try {
        json = JSON.parse(body);
    } catch {
        return { problem: `${service} answered ${body.length} characters that are not JSON` };
    }

    const isObject = typeof json === "object" && json !== null;
    const text = isObject ? (json as Record<string, unknown>).text : undefined;
    if (typeof text !== "string") {
        return { problem: `${service} answered JSON without a text string` };
    }

    return { text };
}

function withoutKey(text: string, apiKey: string): string {
    return text.replaceAll(apiKey, "<STT_API_KEY>");
}

// Accepts the base ("https://api.openai.com/v1", with or without a trailing slash) and the full
// endpoint a provider's docs show, which users paste as it is. Only the path is touched, so a
// query such as Azure's "?api-version=..." stays at the end.
function buildTranscriptionsUrl(baseUrl: string): string {
    const parsed = URL.parse(baseUrl);

    // Not a URL: build the request URL as before and let fetch report it
    if (!parsed) {
        return `${baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
    }

    const path = parsed.pathname.replace(/\/+$/, "");
    const hasEndpoint = path.endsWith("/audio/transcriptions");
    parsed.pathname = hasEndpoint ? path : `${path}/audio/transcriptions`;

    return parsed.href;
}
