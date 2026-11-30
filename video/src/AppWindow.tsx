import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import manifest from "../public/app/manifest.json";
import { BLUE, CUT_DONE, CUT_Y, DotGrid, PAPER } from "./DarkOpen";
import { atBar, EASE_GLIDE, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";

// Every picture of the app here is a capture of the real page (video/capture/capture.mjs).
// The video adds only what a headless page cannot show: the window frame, the traffic lights,
// the pointer and the text caret.

const WINDOW = manifest.window;
const WIDE_ZOOM = 1.06;

const UNFOLD: [number, number] = [atBar(3.95), atBar(4.45)];
const DRAG_START = atBar(4.57);
const DRAG_FRAMES = manifest.drag.points.length;
const DRAG_END = DRAG_START + DRAG_FRAMES;
const CLICK = atBar(5.27);
const OPEN_START = CLICK + 2;
const OPEN_FRAMES = 18;
const TYPE_START = atBar(6);
const SEND = atBar(7.5);
const SEND_FRAMES = 52;

const PUSH: [number, number] = [atBar(5.12), atBar(6.02)];
// What the push-in frames: the selected data with the AI input under it
const CLOSE_FOCUS = {
    x: manifest.input.x + manifest.input.width / 2 - 14,
    y: manifest.input.y - 43,
};
const CLOSE_ZOOM = 2.74;

const TYPE_FRAMES = typingSchedule(manifest.requestText);

/** The bright stage: the app window unfolds from the cut line, then one take of select, ask and type. */
export const AppWindowShot: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame < UNFOLD[0]) {
        return null;
    }

    const zoom = interpolate(frame, [UNFOLD[1], PUSH[0], PUSH[1], SEND, atBar(8)], [WIDE_ZOOM, 1.1, CLOSE_ZOOM, 2.8, 2.36], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: [Easing.linear, Easing.bezier(...EASE_GLIDE), Easing.inOut(Easing.sin), Easing.in(Easing.cubic)],
    });
    const focusX = interpolate(frame, [PUSH[0], PUSH[1], SEND, atBar(8)], [WINDOW.width / 2, CLOSE_FOCUS.x, CLOSE_FOCUS.x + 44, 740], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: [Easing.bezier(...EASE_GLIDE), Easing.inOut(Easing.sin), Easing.in(Easing.cubic)],
    });
    const focusY = interpolate(frame, [PUSH[0], PUSH[1], SEND, atBar(8)], [WINDOW.height / 2, CLOSE_FOCUS.y, CLOSE_FOCUS.y, 640], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: [Easing.bezier(...EASE_GLIDE), Easing.linear, Easing.in(Easing.cubic)],
    });

    // The window opens from the line that cut the dark page
    const cutInWindow = (CUT_Y - (HEIGHT / 2 - (WINDOW.height / 2) * WIDE_ZOOM)) / WIDE_ZOOM;
    const hiddenAbove = tween(frame, UNFOLD, [cutInWindow, 0]);
    const hiddenBelow = tween(frame, UNFOLD, [WINDOW.height - cutInWindow, 0]);
    const edgeOpacity = tween(frame, [UNFOLD[1] - 22, UNFOLD[1]], [1, 0], EASE_OUT);

    return (
        <AbsoluteFill style={{ overflow: "hidden" }}>
            {frame > CUT_DONE ? (
                <AbsoluteFill style={{ backgroundColor: PAPER }}>
                    <DotGrid offsetY={-frame * 0.2} color="rgba(15,16,21,0.07)" />
                </AbsoluteFill>
            ) : null}
            <div
                style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: WINDOW.width,
                    height: WINDOW.height,
                    transformOrigin: "0 0",
                    translate: `${WIDTH / 2 - focusX * zoom}px ${HEIGHT / 2 - focusY * zoom}px`,
                    scale: String(zoom),
                }}
            >
                <div
                    style={{
                        position: "absolute",
                        left: 0,
                        top: hiddenAbove,
                        width: WINDOW.width,
                        height: WINDOW.height - hiddenAbove - hiddenBelow,
                        overflow: "hidden",
                        borderRadius: 14,
                        boxShadow: "0 0 0 0.5px rgba(0,0,0,0.22), 0 28px 80px rgba(15,16,21,0.20), 0 6px 18px rgba(15,16,21,0.10)",
                        backgroundColor: "#FFFFFF",
                    }}
                >
                    <div style={{ position: "absolute", left: 0, top: -hiddenAbove, width: WINDOW.width, height: WINDOW.height }}>
                        <AppPicture />
                        <TrafficLights />
                        <Caret />
                        <ClickRing />
                        <Pointer />
                    </div>
                </div>
                {/* The cut line rides the window's top and bottom edges while it opens */}
                {[hiddenAbove, WINDOW.height - hiddenBelow].map((y, edge) => (
                    <div
                        // Not keyed by y: both edges start at the same height, and two children with one
                        // key left a stray line behind in one render tab (it showed every 6th frame)
                        key={edge}
                        style={{
                            position: "absolute",
                            left: 0,
                            top: y - 1,
                            width: WINDOW.width,
                            height: 2,
                            backgroundColor: BLUE,
                            opacity: edgeOpacity,
                        }}
                    />
                ))}
            </div>
        </AbsoluteFill>
    );
};

/** The capture that shows at this frame, and over it the input as typed so far. */
const AppPicture: React.FC = () => {
    const frame = useCurrentFrame();
    const typed = typedCount(frame);
    const clip = manifest.inputClip;
    const full: React.CSSProperties = { position: "absolute", left: 0, top: 0, width: WINDOW.width, height: WINDOW.height };

    return (
        <>
            <Img src={staticFile(`app/${basePicture(frame)}.png`)} style={full} />
            {typed > 0 && frame < SEND ? (
                <Img
                    src={staticFile(`app/type-${String(typed).padStart(2, "0")}.png`)}
                    style={{ position: "absolute", left: clip.x, top: clip.y, width: clip.width, height: clip.height }}
                />
            ) : null}
        </>
    );
};

function basePicture(frame: number): string {
    if (frame < DRAG_START) {
        return "idle";
    }
    if (frame < DRAG_END) {
        return `drag-${String(frame - DRAG_START + 1).padStart(2, "0")}`;
    }
    if (frame < OPEN_START) {
        return "selected";
    }
    if (frame < OPEN_START + OPEN_FRAMES) {
        return `open-${String(frame - OPEN_START).padStart(2, "0")}`;
    }
    if (frame < SEND) {
        return "input-open";
    }
    if (frame < SEND + SEND_FRAMES) {
        return `send-${String(frame - SEND).padStart(2, "0")}`;
    }
    return "working";
}

/**
 * The frame each character lands on. An uneven rhythm, a little slower after a space, like a
 * person typing about 17 characters a second (Google's films type at 14 to 22).
 */
function typingSchedule(text: string): number[] {
    const rhythm = [3, 3, 4, 2, 3, 5, 3, 2, 4, 3];
    const frames: number[] = [];
    let at = TYPE_START;
    for (let i = 0; i < text.length; i++) {
        frames.push(at);
        at += rhythm[i % rhythm.length];
        if (text[i] === " ") {
            at += 2;
        }
    }
    return frames;
}

function typedCount(frame: number): number {
    return TYPE_FRAMES.filter((at) => at <= frame).length;
}

const TrafficLights: React.FC = () => (
    <svg style={{ position: "absolute", left: 14, top: 14, width: 52, height: 12 }} viewBox="0 0 52 12">
        {["#FF5F57", "#FEBC2E", "#28C840"].map((fill, i) => (
            <circle key={fill} cx={6 + i * 20} cy={6} r={5.75} fill={fill} stroke="rgba(0,0,0,0.12)" strokeWidth={0.5} />
        ))}
    </svg>
);

/** The field's caret: the page's own blinks on Chromium's clock, so it was hidden for the capture. */
const Caret: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame < OPEN_START + 6 || frame >= SEND) {
        return null;
    }

    const typed = typedCount(frame);
    const lastKey = typed > 0 ? TYPE_FRAMES[typed - 1] : OPEN_START;
    const sinceKey = frame - lastKey;
    // Solid while typing, then the usual half-second blink
    const isOn = sinceKey < 30 || Math.floor((sinceKey - 30) / 30) % 2 === 1;
    if (!isOn) {
        return null;
    }

    const caret = manifest.carets[typed];
    return (
        <div
            style={{
                position: "absolute",
                left: caret.x + 0.75,
                top: caret.y,
                width: 1.25,
                height: caret.height,
                borderRadius: 1,
                backgroundColor: "#3C69FD",
            }}
        />
    );
};

const FLOATING_CENTRE = {
    x: manifest.floating.x + manifest.floating.width / 2,
    y: manifest.floating.y + manifest.floating.height / 2,
};

const ClickRing: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame < CLICK || frame > CLICK + 24) {
        return null;
    }

    const radius = tween(frame, [CLICK, CLICK + 24], [8, 30], EASE_OUT);
    return (
        <div
            style={{
                position: "absolute",
                left: FLOATING_CENTRE.x - radius,
                top: FLOATING_CENTRE.y - radius,
                width: radius * 2,
                height: radius * 2,
                borderRadius: "50%",
                border: "1.5px solid #1B1B1F",
                opacity: tween(frame, [CLICK, CLICK + 24], [0.45, 0], EASE_OUT),
            }}
        />
    );
};

/** The Mac pointer: you. It drags the selection, presses the AI button, then leaves the frame. */
const Pointer: React.FC = () => {
    const frame = useCurrentFrame();
    const { x, y } = pointerAt(frame);
    const press = tween(frame, [CLICK - 3, CLICK], [1, 0.88], EASE_OUT) + tween(frame, [CLICK, CLICK + 8], [0, 0.12], EASE_OUT);

    return (
        <svg
            viewBox="0 0 17 24"
            style={{
                position: "absolute",
                left: x,
                top: y,
                width: 17,
                height: 24,
                overflow: "visible",
                transformOrigin: "0 0",
                scale: String(press),
                filter: "drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))",
            }}
        >
            <path
                d="M1 1 L1 17.2 L5.1 13.4 L7.9 19.9 L10.5 18.8 L7.7 12.5 L13.2 12.5 Z"
                fill="#111114"
                stroke="#FFFFFF"
                strokeWidth={1.3}
                strokeLinejoin="round"
            />
        </svg>
    );
};

function pointerAt(frame: number): { x: number; y: number } {
    const rest = { x: 870, y: 470 };
    const dragFrom = manifest.drag.from;
    const dragTo = manifest.drag.points[DRAG_FRAMES - 1];

    if (frame < DRAG_START) {
        const approach: [number, number] = [DRAG_START - 44, DRAG_START - 3];
        return {
            x: tween(frame, approach, [rest.x, dragFrom.x]),
            y: tween(frame, approach, [rest.y, dragFrom.y]),
        };
    }
    if (frame < DRAG_END) {
        return manifest.drag.points[frame - DRAG_START];
    }

    // The pointer's tip lands a little inside the button, not on its centre
    const button = { x: FLOATING_CENTRE.x - 3, y: FLOATING_CENTRE.y - 2 };
    const toButton: [number, number] = [DRAG_END + 6, CLICK - 4];
    const leave: [number, number] = [CLICK + 12, PUSH[1]];
    return {
        x: tween(frame, toButton, [dragTo.x, button.x]) + tween(frame, leave, [0, 420]),
        y: tween(frame, toButton, [dragTo.y, button.y]) + tween(frame, leave, [0, 90]),
    };
}
