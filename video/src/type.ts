import { loadFont } from "@remotion/google-fonts/Inter";
import { useEffect, useState } from "react";
import { continueRender, delayRender } from "remotion";

const font = loadFont("normal", {
    weights: ["500", "600"],
    subsets: ["latin"],
});

export const FONT_FAMILY = font.fontFamily;

export type TextStyle = {
    size: number;
    weight: number;
    /** Letter spacing in em. */
    tracking: number;
};

/**
 * The width of each string in the stage font, so shapes can be drawn around words. Null until the
 * font has loaded (the render waits for it). Pass module-level constants: they are measured once.
 */
export function useTextWidths(texts: readonly string[], style: TextStyle): Record<string, number> | null {
    const [widths, setWidths] = useState<Record<string, number> | null>(null);
    const [handle] = useState(() => delayRender("Measuring text"));

    useEffect(() => {
        font.waitUntilDone().then(() => {
            setWidths(measure(texts, style));
            continueRender(handle);
        });
    }, [texts, style, handle]);

    return widths;
}

function measure(texts: readonly string[], style: TextStyle): Record<string, number> {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) {
        throw new Error("No 2D canvas to measure text with");
    }

    context.font = `${style.weight} ${style.size}px ${FONT_FAMILY}`;
    context.letterSpacing = `${style.tracking * style.size}px`;
    const widths: Record<string, number> = {};
    for (const text of texts) {
        widths[text] = context.measureText(text).width;
    }
    return widths;
}
