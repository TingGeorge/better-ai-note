import { Img, staticFile, useCurrentFrame } from "remotion";
import { EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";

// One filmed take of the real app (video/capture/stage.mjs): a picture of the whole window for
// every film frame, plus where the pointer and the text caret were. The video adds only what a
// headless page cannot show: the window's frame and shadow, the traffic lights, the pointer and
// the caret.

export type ShotManifest = {
    window: { width: number; height: number };
    /** The film frame of the first picture. */
    startFrame: number;
    /** For each frame from startFrame on, which picture shows. */
    frames: number[];
    pointer: number[][];
    /** The text caret as [x, y, height, onCanvas], or null when nothing is being typed in. onCanvas is 1 in a label on the canvas. */
    carets: (number[] | null)[];
    /** Film frames at which the mouse button went down. */
    clicks: number[];
    /** Named film frames: "selected", "inputOpen", "typing", "sent", "drawing", "landed"... */
    marks: Record<string, number>;
    /** Rectangles in the window, measured during the take. */
    rects?: Record<string, { x: number; y: number; width: number; height: number }>;
};

/** What the camera looks at: the window point at the middle of the frame, and how large the window is drawn. */
export type Camera = {
    x: number;
    y: number;
    zoom: number;
};

type Props = {
    name: string;
    manifest: ShotManifest;
    camera: Camera;
    /** While the window is still opening: how much of it is hidden above and below, and how visible the opening edges are. */
    closed?: { above: number; below: number; edge: number };
    edgeColor?: string;
    /** A fixed picture of the take instead of the one for the current frame, and no pointer: for a take used as a still. */
    still?: number;
};

export const AppShot: React.FC<Props> = ({ name, manifest, camera, closed, edgeColor, still }) => {
    const frame = useCurrentFrame();
    const { width, height } = manifest.window;
    const above = closed?.above ?? 0;
    const below = closed?.below ?? 0;
    const index = still ?? Math.min(Math.max(Math.floor(frame) - manifest.startFrame, 0), manifest.frames.length - 1);
    const picture = `app/${name}/p${String(manifest.frames[index]).padStart(4, "0")}.png`;
    // The shadow is sized in screen pixels: enlarged with a close-up it becomes a heavy grey ring round the window
    const onScreen = 1 / camera.zoom;

    return (
        <div
            style={{
                position: "absolute",
                left: 0,
                top: 0,
                width,
                height,
                transformOrigin: "0 0",
                translate: `${WIDTH / 2 - camera.x * camera.zoom}px ${HEIGHT / 2 - camera.y * camera.zoom}px`,
                scale: String(camera.zoom),
            }}
        >
            <div
                style={{
                    position: "absolute",
                    left: 0,
                    top: above,
                    width,
                    height: height - above - below,
                    overflow: "hidden",
                    borderRadius: 14,
                    boxShadow: `0 0 0 ${0.5 * onScreen}px rgba(0,0,0,0.22), 0 ${28 * onScreen}px ${80 * onScreen}px rgba(15,16,21,0.20), 0 ${6 * onScreen}px ${18 * onScreen}px rgba(15,16,21,0.10)`,
                    backgroundColor: "#FFFFFF",
                }}
            >
                <div style={{ position: "absolute", left: 0, top: -above, width, height }}>
                    <Img src={staticFile(picture)} style={{ position: "absolute", left: 0, top: 0, width, height }} />
                    <TrafficLights />
                    <Caret manifest={manifest} index={index} />
                    <ClickRings manifest={manifest} />
                    {still === undefined ? <Pointer manifest={manifest} index={index} /> : null}
                </div>
            </div>
            {closed && closed.edge > 0
                ? [above, height - below].map((y, edge) => (
                      <div
                          // Not keyed by y: both edges start at the same height, and two children with one
                          // key left a stray line behind in one render tab (it showed every 6th frame)
                          key={edge}
                          style={{
                              position: "absolute",
                              left: 0,
                              top: y - 1,
                              width,
                              height: 2,
                              backgroundColor: edgeColor,
                              opacity: closed.edge,
                          }}
                      />
                  ))
                : null}
        </div>
    );
};

export const TrafficLights: React.FC = () => (
    <svg style={{ position: "absolute", left: 14, top: 14, width: 52, height: 12 }} viewBox="0 0 52 12">
        {["#FF5F57", "#FEBC2E", "#28C840"].map((fill, i) => (
            <circle key={fill} cx={6 + i * 20} cy={6} r={5.75} fill={fill} stroke="rgba(0,0,0,0.12)" strokeWidth={0.5} />
        ))}
    </svg>
);

/** The field's caret: the page's own blinks on the browser's clock, so it was hidden for the take. */
const Caret: React.FC<{ manifest: ShotManifest; index: number }> = ({ manifest, index }) => {
    const caret = manifest.carets[index];
    if (!caret) {
        return null;
    }

    // Solid for half a second after it last moved, then the usual blink
    let still = 0;
    while (still < index && manifest.carets[index - still - 1]?.[0] === caret[0]) {
        still += 1;
    }
    const isOn = still < 30 || Math.floor((still - 30) / 30) % 2 === 1;
    if (!isOn) {
        return null;
    }

    return (
        <div
            style={{
                position: "absolute",
                left: caret[0] + 0.75,
                top: caret[1],
                width: 1.25,
                height: caret[2],
                borderRadius: 1,
                // The app's accent in its own field; in a label on the canvas the caret has the text's colour
                backgroundColor: caret[3] === 1 ? "#1E1E1E" : "#3C69FD",
            }}
        />
    );
};

const ClickRings: React.FC<{ manifest: ShotManifest }> = ({ manifest }) => {
    const frame = useCurrentFrame();

    return (
        <>
            {manifest.clicks.map((click) => {
                if (frame < click || frame > click + 24) {
                    return null;
                }

                const [x, y] = manifest.pointer[click - manifest.startFrame];
                const radius = tween(frame, [click, click + 24], [8, 30], EASE_OUT);
                return (
                    <div
                        key={click}
                        style={{
                            position: "absolute",
                            left: x - radius,
                            top: y - radius,
                            width: radius * 2,
                            height: radius * 2,
                            borderRadius: "50%",
                            border: "1.5px solid #1B1B1F",
                            opacity: tween(frame, [click, click + 24], [0.45, 0], EASE_OUT),
                        }}
                    />
                );
            })}
        </>
    );
};

/** The Mac pointer: you. */
const Pointer: React.FC<{ manifest: ShotManifest; index: number }> = ({ manifest, index }) => {
    const frame = useCurrentFrame();
    const opacity = pointerOpacity(manifest, frame);
    if (opacity <= 0) {
        return null;
    }

    const [x, y] = manifest.pointer[index];
    // It dips a little on each press
    const press = manifest.clicks.reduce(
        (scale, click) =>
            scale - tween(frame, [click - 3, click], [0, 0.12], EASE_OUT) + tween(frame, [click, click + 8], [0, 0.12], EASE_OUT),
        1,
    );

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
                opacity,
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

/**
 * How visible the pointer is. macOS hides it while you type and shows it again when the mouse
 * moves; and once it has nothing more to do in a take, the film lets it go.
 */
function pointerOpacity(manifest: ShotManifest, frame: number): number {
    const { pointer, clicks, marks, startFrame } = manifest;
    const moves: number[] = [];
    for (let i = 1; i < pointer.length; i++) {
        if (pointer[i][0] !== pointer[i - 1][0] || pointer[i][1] !== pointer[i - 1][1]) {
            moves.push(startFrame + i);
        }
    }

    // Typing starts in the AI's field at "typing", and in a label a moment after the double-click of "retype"
    const typingStarts: number[] = [];
    if (marks.typing !== undefined) {
        typingStarts.push(marks.typing);
    }
    if (marks.retype !== undefined) {
        typingStarts.push(marks.retype + 8);
    }

    let opacity = 1;
    for (const typing of typingStarts) {
        const movesAgain = moves.find((move) => move > typing);
        const whileTyping = tween(frame, [typing, typing + 6], [1, 0], EASE_OUT);
        const back = movesAgain === undefined ? 0 : tween(frame, [movesAgain, movesAgain + 5], [0, 1], EASE_OUT);
        opacity = Math.min(opacity, Math.max(whileTyping, back));
    }

    const lastAct = Math.max(startFrame, ...moves, ...clicks);
    return Math.min(opacity, tween(frame, [lastAct + 30, lastAct + 48], [1, 0], EASE_OUT));
}
