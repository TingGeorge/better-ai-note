import { Easing, interpolate, useCurrentFrame } from "remotion";
import architecture from "../public/app/architecture/manifest.json";
import astronomy from "../public/app/astronomy/manifest.json";
import computing from "../public/app/computing/manifest.json";
import { AppShot, type Camera, type ShotManifest } from "./AppShot";
import { Keys } from "./Bright";
import { BLUE, CUT_Y } from "./DarkOpen";
import { atBar, EASE_GLIDE, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";

// The camera work for each filmed take. The takes themselves are the real app (see AppShot).

export const ASTRONOMY = astronomy as ShotManifest;
export const COMPUTING = computing as ShotManifest;
export const ARCHITECTURE = architecture as ShotManifest;

const WIDE_ZOOM = 1.06;
const glide = Easing.bezier(...EASE_GLIDE);
const steady = Easing.linear;
// The keyed path stops for a frame at every key and can turn on the spot. What the viewer gets is
// that path averaged over a third of a second, so each move runs into the next one.
const SMOOTHING_FRAMES = 10;

/** One camera position at a film frame, and the easing of the move that arrives there. */
type Key = {
    at: number;
    zoom: number;
    x: number;
    y: number;
    ease?: (t: number) => number;
};

function cameraThrough(frame: number, keys: Key[]): Camera {
    const sum = { zoom: 0, x: 0, y: 0 };
    let total = 0;
    for (let offset = -SMOOTHING_FRAMES; offset <= SMOOTHING_FRAMES; offset++) {
        // Nearer moments count for more
        const weight = SMOOTHING_FRAMES + 1 - Math.abs(offset);
        const pose = keyedCamera(frame + offset, keys);
        sum.zoom += pose.zoom * weight;
        sum.x += pose.x * weight;
        sum.y += pose.y * weight;
        total += weight;
    }

    return { zoom: sum.zoom / total, x: sum.x / total, y: sum.y / total };
}

function keyedCamera(frame: number, keys: Key[]): Camera {
    const frames = keys.map((key) => key.at);
    const easing = keys.slice(1).map((key) => key.ease ?? steady);
    const along = (values: number[]) =>
        interpolate(frame, frames, values, { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
    return {
        zoom: along(keys.map((key) => key.zoom)),
        x: along(keys.map((key) => key.x)),
        y: along(keys.map((key) => key.y)),
    };
}

function rectOf(shot: ShotManifest, name: string) {
    const rect = shot.rects?.[name];
    if (!rect) {
        throw new Error(`The take has no "${name}" rectangle: film it again with capture/shots.mjs`);
    }
    return rect;
}

const middleOf = (rect: { x: number; y: number; width: number; height: number }) => ({
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
});

/** How much the AI is at work at this frame, 0 to 1: from the send to a moment after the result lands. */
export function aiAtWork(frame: number): number {
    return Math.max(
        ...[ASTRONOMY, COMPUTING, ARCHITECTURE].map(
            ({ marks }) => tween(frame, [marks.sent, marks.drawing], [0, 1], EASE_OUT) - tween(frame, [marks.landed, marks.landed + 50], [0, 1], EASE_OUT),
        ),
    );
}

/** Demo 1: the window unfolds from the cut line; select, ask, type; pull back; the result lands; push in on it. */
export const AstronomyDemo: React.FC = () => {
    const frame = useCurrentFrame();
    const shot = ASTRONOMY;
    const marks = shot.marks;
    const { width, height } = shot.window;
    const unfold: [number, number] = [shot.startFrame, atBar(4.45)];
    const end = shot.startFrame + shot.frames.length;

    const input = rectOf(shot, "input");
    const result = middleOf(rectOf(shot, "result"));
    // What the push-in frames: the selected data with the AI input under it
    const close = { x: input.x + input.width / 2 - 14, y: input.y - 43 };
    const middle = { x: width / 2, y: height / 2 };
    const camera = cameraThrough(frame, [
        { at: unfold[1], zoom: WIDE_ZOOM, ...middle },
        { at: marks.inputOpen - 17, zoom: 1.1, ...middle },
        { at: marks.typing + 2, zoom: 2.74, ...close, ease: glide },
        { at: marks.sent, zoom: 2.8, x: close.x + 44, y: close.y },
        { at: marks.drawing - 13, zoom: 0.98, ...middle, ease: glide },
        { at: marks.landed + 50, zoom: 1.0, ...middle },
        { at: end, zoom: 1.46, x: result.x, y: result.y - 40, ease: glide },
    ]);

    // The window opens from the line that cut the dark page
    const cutInWindow = (CUT_Y - (HEIGHT / 2 - (height / 2) * WIDE_ZOOM)) / WIDE_ZOOM;
    const closed = {
        above: tween(frame, unfold, [cutInWindow, 0]),
        below: tween(frame, unfold, [height - cutInWindow, 0]),
        edge: tween(frame, [unfold[1] - 22, unfold[1]], [1, 0], EASE_OUT),
    };

    // Not before its take starts: the shut window is two blue edge lines, and they would lie across the dark opening
    if (frame < shot.startFrame) {
        return null;
    }

    return <AppShot name="astronomy" manifest={shot} camera={camera} closed={closed} edgeColor={BLUE} />;
};

/** Demo 2: select the dates, speak, and the list turns into a timeline where it stands. */
export const ComputingDemo: React.FC = () => {
    const frame = useCurrentFrame();
    const shot = COMPUTING;
    const marks = shot.marks;
    const { width, height } = shot.window;
    const end = shot.startFrame + shot.frames.length;

    const input = rectOf(shot, "input");
    const result = middleOf(rectOf(shot, "result"));
    const close = { x: input.x + input.width / 2 - 10, y: input.y - 36 };
    const middle = { x: width / 2, y: height / 2 };
    const camera = cameraThrough(frame, [
        { at: shot.startFrame, zoom: 1.0, ...middle },
        { at: marks.inputOpen - 12, zoom: 1.04, ...middle },
        { at: marks.recording + 14, zoom: 2.5, ...close, ease: glide },
        { at: marks.sent, zoom: 2.62, x: close.x + 24, y: close.y },
        { at: marks.drawing - 8, zoom: 1.0, ...middle, ease: glide },
        { at: marks.landed + 16, zoom: 1.03, ...middle },
        { at: end, zoom: 1.5, x: result.x - 60, y: result.y, ease: glide },
    ]);

    return <AppShot name="computing" manifest={shot} camera={camera} />;
};

/** Demo 3: an architecture diagram lands; one Cmd-Z takes it all back; redo; then drag a box and retype a label. */
export const ArchitectureDemo: React.FC = () => {
    const frame = useCurrentFrame();
    const shot = ARCHITECTURE;
    const marks = shot.marks;
    const { width, height } = shot.window;
    const end = shot.startFrame + shot.frames.length;

    const input = rectOf(shot, "input");
    const result = rectOf(shot, "result");
    const close = { x: input.x + input.width / 2 - 10, y: input.y - 30 };
    const middle = { x: width / 2, y: height / 2 };
    const diagram = middleOf(result);
    // While a box is dragged the camera only leans towards it: the drag reads against a steady picture
    const duringDrag = { x: diagram.x + 80, y: diagram.y - 30 };
    // The box whose label is retyped, by where the AI put it inside its diagram
    const queueBox = { x: result.x + 350, y: result.y + 215 };
    const camera = cameraThrough(frame, [
        { at: shot.startFrame, zoom: 1.0, ...middle },
        { at: marks.typing - 6, zoom: 1.04, ...middle },
        { at: marks.typing + 34, zoom: 2.3, ...close, ease: glide },
        { at: marks.sent, zoom: 2.36, x: close.x + 20, y: close.y },
        { at: marks.drawing, zoom: 0.99, ...middle, ease: glide },
        { at: marks.landed + 10, zoom: 1.01, ...middle },
        { at: marks.undo - 6, zoom: 1.2, ...diagram, ease: glide },
        { at: marks.redo + 14, zoom: 1.23, ...diagram },
        { at: marks.drag + 30, zoom: 1.36, ...duringDrag },
        { at: marks.retype + 16, zoom: 2.05, ...queueBox, ease: glide },
        { at: end, zoom: 2.1, ...queueBox },
    ]);

    // The keycaps lie on the paper just under the window, so they leave the frame with it
    const keys = {
        x: WIDTH / 2 + (diagram.x - camera.x) * camera.zoom,
        y: HEIGHT / 2 + (height + 26 - camera.y) * camera.zoom,
    };

    return (
        <>
            <AppShot name="architecture" manifest={shot} camera={camera} />
            <Keys keys={["⌘", "Z"]} start={marks.undo} x={keys.x} y={keys.y} />
            <Keys keys={["⇧", "⌘", "Z"]} start={marks.redo} x={keys.x} y={keys.y} />
        </>
    );
};
