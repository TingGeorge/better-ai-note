import { CameraMotionBlur } from "@remotion/motion-blur";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { atBar, EASE_GLIDE, EASE_IN, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";
import { type TextStyle, useTextWidths } from "./type";

// The dark opening is one take on one big canvas. A white line (you) draws the mark, a blue dot
// (the AI) lands on it, and from then on the camera follows the dot: it leaves the mark, flies to
// the sentence, draws a button around "AI button" and presses it. The pressed button flattens
// into the line that cuts the page open.

export const PAPER = "#F6F7F9";
export const BLUE = "#3D6BFF";
export const FIELD_BLACK = "#000000";
export const INK = "#F4F4F2";
const MUTED = "#9CA0B4";

// Beats (140 BPM, 4 bars of dark)
const STROKE: [number, number] = [4, 62];
const PULL_BACK: [number, number] = [2, 72];
const ORBIT: [number, number] = [50, 98];
const NAME_START = atBar(1) + 4;
const WHIP: [number, number] = [atBar(1.83), atBar(2.2)];
const BOX_DRAW: [number, number] = [atBar(2.33), atBar(2.72)];
const TRACE: [number, number] = [atBar(3), atBar(3.38)];
const PRESS = atBar(3.5);
const FLATTEN: [number, number] = [atBar(3.75), atBar(3.89)];
/** The white has covered the frame: the music's entry. */
export const CUT_DONE = atBar(4) + 2;

// The mark, in its own 100-unit box (mac/Resources/AppIcon.svg): a corner and a dot
export const CORNER_PATH = "M35 60V43a8 8 0 0 1 8-8H60";
const CORNER_STRAIGHT = 17;
const CORNER_RADIUS = 8;
const CORNER_ARC = (Math.PI * CORNER_RADIUS) / 2;
const CORNER_LENGTH = CORNER_STRAIGHT * 2 + CORNER_ARC;
// The middle of what the mark covers (31 to 69.5 on both axes)
const MARK_MIDDLE = 50.25;
const MARK_SCALE = 2.6;
const MARK_SIZE = 38.5 * MARK_SCALE;
const MARK_DOT_OFFSET = (62 - MARK_MIDDLE) * MARK_SCALE;
const MARK_DOT_RADIUS = 7.5 * MARK_SCALE;

const NAME = "Invic";
const NAME_STYLE: TextStyle = {
    size: 132,
    weight: 600,
    tracking: -0.04,
};
const NAME_PREFIXES = NAME.split("").map((_, i) => NAME.slice(0, i + 1));
const NAME_GAP = 36;

// The sentence sits further along the canvas. Positions inside it are measured from CARD.
const CARD = {
    x: 2400,
    y: 1000,
};
const CARD_STYLE: TextStyle = {
    size: 124,
    weight: 600,
    tracking: -0.035,
};
const CARD_TEXTS = ["Notes on a", "canvas", "One", "AI button"] as const;
const CARD_LEFT = -680;
const WORD_GAP = 40;
const LINE_HEIGHT = 150;
const LINE_1_Y = -92;
const LINE_2_Y = 92;
const BOX_PADDING = 30;
const PILL_PADDING = 52;
const PILL_RADIUS = LINE_HEIGHT / 2;
const CARD_DOT_RADIUS = 12;
/** The height at which the page is cut open, on screen: the middle of the button. The window unfolds from it. */
export const CUT_Y = HEIGHT / 2 + LINE_2_Y;

type Point = {
    x: number;
    y: number;
};

type Rect = {
    left: number;
    top: number;
    width: number;
    height: number;
};

/** Where everything on the canvas sits, once the text has been measured. */
type Layout = {
    markRestX: number;
    nameLeft: number;
    /** Each letter's left edge inside the name, and its width. */
    letters: { left: number; width: number }[];
    box: Rect;
    pill: Rect;
};

export const DarkOpen: React.FC = () => {
    const frame = useCurrentFrame();
    const nameWidths = useTextWidths(NAME_PREFIXES, NAME_STYLE);
    const cardWidths = useTextWidths(CARD_TEXTS, CARD_STYLE);
    if (frame > CUT_DONE || nameWidths === null || cardWidths === null) {
        return null;
    }

    const layout = layoutOf(nameWidths, cardWidths);
    return (
        <AbsoluteFill style={{ backgroundColor: FIELD_BLACK, overflow: "hidden" }}>
            <Field layout={layout} />
            <Grain />
            {/* Real motion blur: every frame is the average of 16 moments, so the whip smears instead of strobing */}
            <CameraMotionBlur shutterAngle={200} samples={16}>
                <Canvas layout={layout} />
            </CameraMotionBlur>
            <Curtain />
        </AbsoluteFill>
    );
};

function layoutOf(nameWidths: Record<string, number>, cardWidths: Record<string, number>): Layout {
    const nameWidth = nameWidths[NAME];
    const lockupLeft = -(MARK_SIZE + NAME_GAP + nameWidth) / 2;
    const letters = NAME_PREFIXES.map((prefix, i) => {
        const left = i === 0 ? 0 : nameWidths[NAME_PREFIXES[i - 1]];
        return { left, width: nameWidths[prefix] - left };
    });

    return {
        markRestX: lockupLeft + MARK_SIZE / 2,
        nameLeft: lockupLeft + MARK_SIZE + NAME_GAP,
        letters,
        box: {
            left: CARD_LEFT + cardWidths["Notes on a"] + WORD_GAP,
            top: LINE_1_Y - LINE_HEIGHT / 2,
            width: cardWidths.canvas + BOX_PADDING * 2,
            height: LINE_HEIGHT,
        },
        pill: {
            left: CARD_LEFT + cardWidths.One + WORD_GAP,
            top: LINE_2_Y - LINE_HEIGHT / 2,
            width: cardWidths["AI button"] + PILL_PADDING * 2,
            height: LINE_HEIGHT,
        },
    };
}

// --- The camera ---

type Camera = Point & {
    zoom: number;
};

/** Starts tight on the pen tip, pulls back to the mark, then whips to the sentence behind the dot. */
function cameraAt(frame: number): Camera {
    const tip = penTip(strokeProgress(frame), 0);
    const onTip = tween(frame, PULL_BACK, [1, 0]);
    const whip = tween(frame, WHIP, [0, 1]);
    // After the whip the push never stops: it reaches 1 exactly when the button has become the cut line
    const zoom = interpolate(frame, [PULL_BACK[0], PULL_BACK[1], WHIP[0], WHIP[1], FLATTEN[1]], [4.2, 1, 1.07, 0.93, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: [Easing.bezier(...EASE_GLIDE), Easing.linear, Easing.bezier(...EASE_GLIDE), Easing.linear],
    });

    return {
        x: tip.x * onTip + CARD.x * whip,
        y: tip.y * onTip + CARD.y * whip,
        zoom,
    };
}

const strokeProgress = (frame: number): number => tween(frame, STROKE, [0, 1], [0.45, 0, 0.2, 1]);

/** The point `progress` of the way along the corner, on the canvas, for a mark centred at `markX`. */
function penTip(progress: number, markX: number): Point {
    const along = progress * CORNER_LENGTH;
    let unit: Point;
    if (along <= CORNER_STRAIGHT) {
        unit = { x: 35, y: 60 - along };
    } else if (along <= CORNER_STRAIGHT + CORNER_ARC) {
        const angle = (along - CORNER_STRAIGHT) / CORNER_RADIUS;
        unit = { x: 43 - CORNER_RADIUS * Math.cos(angle), y: 43 - CORNER_RADIUS * Math.sin(angle) };
    } else {
        unit = { x: 43 + along - CORNER_STRAIGHT - CORNER_ARC, y: 35 };
    }

    return {
        x: (unit.x - MARK_MIDDLE) * MARK_SCALE + markX,
        y: (unit.y - MARK_MIDDLE) * MARK_SCALE,
    };
}

// --- The background ---

// The owner's background, from their Canva page: a circular gradient, black at its centre in the
// top left corner and this indigo one frame-diagonal away. The film keeps the two colours but lets
// the light move: it comes up as the mark appears, beats when the dot lands and when the button
// is pressed, swings round to the bottom left during the whip, and never quite stands still.
export const FIELD_INDIGO = "#3432C7";
export const FIELD_RADIUS = Math.hypot(WIDTH, HEIGHT);

const Field: React.FC<{ layout: Layout }> = ({ layout }) => {
    const frame = useCurrentFrame();
    const camera = cameraAt(frame);
    const onScreen = (point: Point): Point => ({
        x: (point.x - camera.x) * camera.zoom + WIDTH / 2,
        y: (point.y - camera.y) * camera.zoom + HEIGHT / 2,
    });

    // Colour follows who is acting: warm where you draw, cool behind the dot, and they mix between
    const drawing =
        tween(frame, [STROKE[0], STROKE[0] + 20], [0, 1]) -
        tween(frame, [ORBIT[1], WHIP[0]], [0, 1]) +
        tween(frame, [BOX_DRAW[0] - 10, BOX_DRAW[0] + 14], [0, 1]) -
        tween(frame, [TRACE[0], TRACE[1]], [0, 1]);
    const hand = frame < WHIP[1] ? onScreen({ x: -120, y: 90 }) : onScreen({ x: CARD.x + layout.box.left + 120, y: CARD.y - 200 });
    const dot = frame >= ORBIT[0] ? onScreen(dotAt(Math.min(frame, TRACE[1]) - 10, layout)) : { x: WIDTH * 0.8, y: HEIGHT * 0.2 };
    const cool = tween(frame, [ORBIT[0], ORBIT[1]], [0, 1]);

    return <DarkBackdrop field={fieldAt(frame)} washes={[
        { color: "255,118,84", x: hand.x, y: hand.y, radius: 640, strength: 0.26 * Math.max(0, drawing) },
        { color: "58,198,255", x: dot.x, y: dot.y, radius: 560, strength: 0.24 * cool },
        { color: "172,92,255", x: WIDTH * 0.78 + 90 * Math.sin(frame / 67), y: HEIGHT * 0.22 + 70 * Math.cos(frame / 53), radius: 720, strength: 0.16 },
    ]} />;
};

export type DarkWash = {
    /** "r,g,b" */
    color: string;
    x: number;
    y: number;
    radius: number;
    /** 0 to 1 */
    strength: number;
};

/** The dark stage: the owner's black-to-indigo gradient, with soft fields of other colours mixed into it. */
export const DarkBackdrop: React.FC<{ field: Point & { radius: number }; washes: DarkWash[] }> = ({ field, washes }) => (
    <AbsoluteFill style={{ backgroundColor: FIELD_BLACK }}>
        <AbsoluteFill
            style={{
                background: `radial-gradient(circle ${field.radius}px at ${field.x}px ${field.y}px, ${FIELD_BLACK} 0%, ${FIELD_INDIGO} 100%)`,
            }}
        />
        {washes.map((wash, i) => (
            <AbsoluteFill
                key={i}
                style={{
                    mixBlendMode: "screen",
                    background: `radial-gradient(circle ${wash.radius}px at ${wash.x}px ${wash.y}px, rgba(${wash.color},${wash.strength.toFixed(3)}) 0%, rgba(${wash.color},0) 100%)`,
                }}
            />
        ))}
    </AbsoluteFill>
);

/** The black centre of the gradient and how far away the full indigo is. */
function fieldAt(frame: number): Point & { radius: number } {
    const swing = tween(frame, WHIP, [0, 1]);
    // After the swing the dark corner keeps sliding along the bottom edge
    const slide = interpolate(frame, [WHIP[1], CUT_DONE], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    const x = -120 * swing + 380 * slide + 46 * Math.sin(frame / 47);
    const y = (HEIGHT + 140) * swing + 34 * Math.cos(frame / 61);

    // Dark at first; the indigo comes in as the camera pulls back
    const dawn = tween(frame, PULL_BACK, [1.9, 1], [0.4, 0, 0.3, 1]);
    const flood = tween(frame, FLATTEN, [1, 0.72], EASE_IN);
    const radius = FIELD_RADIUS * dawn * beat(frame, ORBIT[1]) * beat(frame, PRESS) * flood;
    return { x, y, radius };
}

/** A quick swell of indigo on a hit, easing back over half a second. */
function beat(frame: number, hit: number): number {
    return interpolate(frame, [hit - 3, hit + 4, hit + 34], [1, 0.9, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.quad),
    });
}

/** A fine still grain, barely visible: a long dark gradient shows bands once it is encoded. */
export const Grain: React.FC = () => (
    <svg width="100%" height="100%" style={{ position: "absolute", opacity: 0.1, mixBlendMode: "overlay" }}>
        <filter id="grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={7} />
            <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
    </svg>
);

export const DotGrid: React.FC<{ offsetX?: number; offsetY: number; spacing?: number; color: string }> = ({
    offsetX = 0,
    offsetY,
    spacing = 48,
    color,
}) => (
    <AbsoluteFill
        style={{
            backgroundImage: `radial-gradient(circle, ${color} 1.5px, transparent 1.6px)`,
            backgroundSize: `${spacing}px ${spacing}px`,
            backgroundPosition: `${WIDTH / 2 + offsetX}px ${HEIGHT / 2 + offsetY}px`,
        }}
    />
);

// --- The canvas the camera looks at ---

const Canvas: React.FC<{ layout: Layout }> = ({ layout }) => {
    const frame = useCurrentFrame();
    const camera = cameraAt(frame);
    // The dots are a layer between the background and the drawing: they move and grow less than the drawing does
    const gridZoom = 1 + (camera.zoom - 1) * 0.5;

    return (
        <AbsoluteFill>
            <DotGrid
                offsetX={-camera.x * 0.6 * gridZoom}
                offsetY={-camera.y * 0.6 * gridZoom}
                spacing={48 * gridZoom}
                color="rgba(255,255,255,0.09)"
            />
            <div
                style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    transformOrigin: "0 0",
                    translate: `${WIDTH / 2 - camera.x * camera.zoom}px ${HEIGHT / 2 - camera.y * camera.zoom}px`,
                    scale: String(camera.zoom),
                }}
            >
                <Mark layout={layout} />
                <Name layout={layout} />
                <div style={{ position: "absolute", left: CARD.x, top: CARD.y }}>
                    <Sentence layout={layout} />
                </div>
                <BlueDot layout={layout} />
            </div>
        </AbsoluteFill>
    );
};

const markX = (frame: number, layout: Layout): number => tween(frame, [NAME_START, NAME_START + 44], [0, layout.markRestX]);

const Mark: React.FC<{ layout: Layout }> = ({ layout }) => {
    const frame = useCurrentFrame();
    if (frame < STROKE[0]) {
        return null;
    }

    // The corner gives a little when the dot lands on it
    const give = interpolate(frame, [ORBIT[1], ORBIT[1] + 6, ORBIT[1] + 20], [1, 1.04, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
    });
    const size = 100 * MARK_SCALE;
    return (
        <svg
            viewBox="0 0 100 100"
            style={{
                position: "absolute",
                left: markX(frame, layout) - MARK_MIDDLE * MARK_SCALE,
                top: -MARK_MIDDLE * MARK_SCALE,
                width: size,
                height: size,
                overflow: "visible",
                transformOrigin: `${MARK_MIDDLE}% ${MARK_MIDDLE}%`,
                scale: String(give),
            }}
        >
            <path
                d={CORNER_PATH}
                fill="none"
                stroke={INK}
                strokeWidth={8}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray="1 2"
                strokeDashoffset={1 - strokeProgress(frame)}
            />
        </svg>
    );
};

/** The name is dealt out of the mark's right edge, last letter first, while the mark slides left. */
const Name: React.FC<{ layout: Layout }> = ({ layout }) => {
    const frame = useCurrentFrame();
    if (frame < NAME_START) {
        return null;
    }

    const markRight = markX(frame, layout) + MARK_SIZE / 2;
    const clipLeft = markRight + 12;
    const lineHeight = 172;
    return (
        <div
            style={{
                position: "absolute",
                left: clipLeft,
                top: -lineHeight / 2 - 4,
                width: 900,
                height: lineHeight,
                overflow: "hidden",
                fontSize: NAME_STYLE.size,
                fontWeight: NAME_STYLE.weight,
                letterSpacing: `${NAME_STYLE.tracking}em`,
                lineHeight: `${lineHeight}px`,
                color: INK,
            }}
        >
            {layout.letters.map((letter, i) => {
                const order = layout.letters.length - 1 - i;
                const start = NAME_START + 4 + order * 3;
                const hidden = markRight - letter.width - 8;
                const rest = layout.nameLeft + letter.left;
                const x = hidden + (rest - hidden) * tween(frame, [start, start + 34], [0, 1], EASE_OUT);
                return (
                    <span key={i} style={{ position: "absolute", left: x - clipLeft, top: 0 }}>
                        {NAME[i]}
                    </span>
                );
            })}
        </div>
    );
};

// --- The sentence ---

const Sentence: React.FC<{ layout: Layout }> = ({ layout }) => {
    const text: React.CSSProperties = {
        position: "absolute",
        fontSize: CARD_STYLE.size,
        fontWeight: CARD_STYLE.weight,
        letterSpacing: `${CARD_STYLE.tracking}em`,
        lineHeight: `${LINE_HEIGHT}px`,
        whiteSpace: "nowrap",
    };

    return (
        <>
            <span style={{ ...text, left: CARD_LEFT, top: LINE_1_Y - LINE_HEIGHT / 2, color: MUTED }}>Notes on a</span>
            <BoxedWord box={layout.box} text={text} />
            <span style={{ ...text, left: CARD_LEFT, top: LINE_2_Y - LINE_HEIGHT / 2, color: MUTED }}>One</span>
            <Button pill={layout.pill} text={text} />
        </>
    );
};

/** You draw a box around "canvas", by hand: two loose passes, like a shape drawn in the app. */
const BoxedWord: React.FC<{ box: Rect; text: React.CSSProperties }> = ({ box, text }) => {
    const frame = useCurrentFrame();
    const drawn = [0, 10].map((delay) => tween(frame, [BOX_DRAW[0] + delay, BOX_DRAW[1] + delay], [0, 1], [0.4, 0, 0.3, 1]));
    // The word lights up as the box closes around it
    const lit = tween(frame, [BOX_DRAW[1] - 14, BOX_DRAW[1]], [0, 1], EASE_OUT);
    const { left: l, top: t, width: w, height: h } = box;
    // Corners that miss each other a little and sides that bow: a box drawn by hand, twice
    const passes = [
        `M${l - 3} ${t + 6} Q${l + w * 0.45} ${t - 9} ${l + w + 5} ${t - 2} Q${l + w + 11} ${t + h * 0.55} ${l + w + 2} ${t + h + 3} Q${l + w * 0.5} ${t + h + 10} ${l - 6} ${t + h + 2} Q${l - 11} ${t + h * 0.45} ${l + 2} ${t - 12}`,
        `M${l - 9} ${t - 2} Q${l + w * 0.55} ${t + 6} ${l + w + 9} ${t - 6} Q${l + w - 3} ${t + h * 0.5} ${l + w + 6} ${t + h + 8} Q${l + w * 0.4} ${t + h - 5} ${l - 8} ${t + h + 6} Q${l + 4} ${t + h * 0.5} ${l - 4} ${t - 7}`,
    ];

    return (
        <>
            <span style={{ ...text, left: l + BOX_PADDING, top: t, color: mix(MUTED, INK, lit) }}>canvas</span>
            <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
                {passes.map((d, pass) =>
                    drawn[pass] > 0 ? (
                        <path
                            key={d}
                            d={d}
                            fill="none"
                            stroke={INK}
                            strokeWidth={4.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            pathLength={1}
                            strokeDasharray="1 2"
                            strokeDashoffset={1 - drawn[pass]}
                        />
                    ) : null,
                )}
            </svg>
        </>
    );
};

/** A colour between two hex colours. */
function mix(from: string, to: string, amount: number): string {
    const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mixed = [0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * amount));
    return `rgb(${mixed.join(",")})`;
}

/**
 * The dot draws a button around "AI button", it is pressed, and it flattens into the line that
 * cuts the page: its outline, its fill and its text are one clipped body.
 */
const Button: React.FC<{ pill: Rect; text: React.CSSProperties }> = ({ pill, text }) => {
    const frame = useCurrentFrame();
    const traced = traceProgress(frame);
    if (traced <= 0) {
        return null;
    }

    const body = buttonBody(frame, pill);
    const dot = pointOnPill(pill, traced);
    // The words appear behind the dot as it runs along the top edge
    const topEdgeShare = (pill.width - PILL_RADIUS * 2) / pillPerimeter(pill);
    const revealedTo = traced >= topEdgeShare ? pill.left + pill.width : dot.x - 10;
    const pressed = interpolate(frame, [PRESS - 4, PRESS + 2, PRESS + 16], [1, 0.95, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.quad),
    });
    const fill = tween(frame, [PRESS, PRESS + 16], [0, pill.width * 0.62], EASE_OUT);
    const isFilled = frame >= PRESS + 16;

    return (
        <div
            style={{
                position: "absolute",
                left: body.left,
                top: body.top,
                width: body.width,
                height: body.height,
                borderRadius: body.height / 2,
                overflow: "hidden",
                backgroundColor: isFilled ? BLUE : "transparent",
                transformOrigin: "50% 50%",
                scale: String(pressed),
            }}
        >
            {/* The press: blue spreads from the middle of the button */}
            {frame >= PRESS && !isFilled ? (
                <div
                    style={{
                        position: "absolute",
                        left: pill.left + pill.width / 2 - body.left - fill,
                        top: pill.top + pill.height / 2 - body.top - fill,
                        width: fill * 2,
                        height: fill * 2,
                        borderRadius: "50%",
                        backgroundColor: BLUE,
                    }}
                />
            ) : null}
            <span
                style={{
                    ...text,
                    left: pill.left + PILL_PADDING - body.left,
                    top: pill.top - body.top,
                    color: INK,
                    clipPath: `inset(0 ${Math.max(0, pill.left + pill.width - revealedTo - PILL_PADDING)}px 0 0)`,
                }}
            >
                AI button
            </span>
            {isFilled ? null : (
                <svg
                    style={{ position: "absolute", left: -body.left, top: -body.top, width: 1, height: 1, overflow: "visible" }}
                >
                    <path
                        d={pillPath(pill)}
                        fill="none"
                        stroke={BLUE}
                        strokeWidth={5}
                        pathLength={1}
                        strokeDasharray="1 2"
                        strokeDashoffset={1 - traced}
                    />
                </svg>
            )}
        </div>
    );
};

const traceProgress = (frame: number): number => tween(frame, TRACE, [0, 1], [0.5, 0, 0.2, 1]);

/** The button's rectangle: itself, until it flattens to a 2 px line as wide as the frame. */
function buttonBody(frame: number, pill: Rect): Rect {
    const flat = tween(frame, FLATTEN, [0, 1], [0.6, 0, 0.2, 1]);
    const wide = tween(frame, [FLATTEN[0] + 3, FLATTEN[1] + 2], [0, 1], EASE_IN);
    const height = pill.height + (2 - pill.height) * flat;
    const left = pill.left + (-WIDTH / 2 - 40 - pill.left) * wide;
    const right = pill.left + pill.width + (WIDTH / 2 + 40 - pill.left - pill.width) * wide;

    return {
        left,
        top: pill.top + pill.height / 2 - height / 2,
        width: right - left,
        height,
    };
}

const pillPerimeter = (pill: Rect): number => (pill.width - PILL_RADIUS * 2) * 2 + Math.PI * PILL_RADIUS * 2;

/** The button's outline, clockwise from the left end of its top edge. */
function pillPath(pill: Rect): string {
    const r = PILL_RADIUS;
    const { left: l, top: t, width: w, height: h } = pill;
    return `M${l + r} ${t} H${l + w - r} A${r} ${r} 0 0 1 ${l + w - r} ${t + h} H${l + r} A${r} ${r} 0 0 1 ${l + r} ${t} Z`;
}

/** The point `progress` of the way round that outline. */
function pointOnPill(pill: Rect, progress: number): Point {
    const r = PILL_RADIUS;
    const straight = pill.width - r * 2;
    const curve = Math.PI * r;
    let along = progress * pillPerimeter(pill);
    if (along <= straight) {
        return { x: pill.left + r + along, y: pill.top };
    }

    along -= straight;
    if (along <= curve) {
        const angle = along / r - Math.PI / 2;
        return { x: pill.left + pill.width - r + r * Math.cos(angle), y: pill.top + r + r * Math.sin(angle) };
    }

    along -= curve;
    if (along <= straight) {
        return { x: pill.left + pill.width - r - along, y: pill.top + pill.height };
    }

    along -= straight;
    const angle = along / r + Math.PI / 2;
    return { x: pill.left + r + r * Math.cos(angle), y: pill.top + r + r * Math.sin(angle) };
}

// --- The blue dot ---

const TRAIL_STEPS = 16;

/** The AI: one dot from the first second to the cut, with a comet tail when it moves fast. */
const BlueDot: React.FC<{ layout: Layout }> = ({ layout }) => {
    const frame = useCurrentFrame();
    if (frame < ORBIT[0] || frame > TRACE[1] + 6) {
        return null;
    }

    const at = dotAt(frame, layout);
    const radius = dotRadius(frame);
    const trail = Array.from({ length: TRAIL_STEPS }, (_, i) => dotAt(frame - (i + 1) * 0.8, layout));
    const points = [at, ...trail];

    return (
        <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
            {points.slice(1).map((point, i) => (
                <line
                    key={i}
                    x1={points[i].x}
                    y1={points[i].y}
                    x2={point.x}
                    y2={point.y}
                    stroke={BLUE}
                    strokeWidth={radius * 1.5 * (1 - i / TRAIL_STEPS)}
                    strokeLinecap="round"
                    opacity={0.8 * (1 - i / TRAIL_STEPS)}
                />
            ))}
            <LandingRing at={at} />
            <circle cx={at.x} cy={at.y} r={radius} fill={BLUE} />
        </svg>
    );
};

function dotAt(frame: number, layout: Layout): Point {
    const rest = { x: markX(frame, layout) + MARK_DOT_OFFSET, y: MARK_DOT_OFFSET };
    if (frame <= ORBIT[1]) {
        return orbitPoint(frame);
    }
    if (frame <= WHIP[0] - 8) {
        return rest;
    }

    const pill = layout.pill;
    const waiting = { x: CARD.x + pill.left + PILL_RADIUS, y: CARD.y + pill.top };
    if (frame <= WHIP[1]) {
        // It leans back before it goes, then flies on a shallow arc with the camera behind it
        const windUp = interpolate(frame, [WHIP[0] - 8, WHIP[0], WHIP[0] + 5], [0, 1, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.inOut(Easing.quad),
        });
        const flight = tween(frame, WHIP, [0, 1]);
        const lift = Math.sin(flight * Math.PI) * 190;
        return {
            x: rest.x + (waiting.x - rest.x) * flight - 16 * windUp,
            y: rest.y + (waiting.y - rest.y) * flight - 11 * windUp - lift,
        };
    }
    if (frame <= TRACE[0]) {
        return waiting;
    }

    const onPill = pointOnPill(pill, traceProgress(frame));
    return { x: CARD.x + onPill.x, y: CARD.y + onPill.y };
}

/** It spirals in around the mark, most of a turn, from outside the frame. */
function orbitPoint(frame: number): Point {
    const arrived = tween(frame, ORBIT, [0, 1], [0.3, 0, 0.25, 1]);
    const restAngle = Math.PI / 4;
    const restRadius = MARK_DOT_OFFSET * Math.SQRT2;
    const angle = restAngle - (1 - arrived) * Math.PI * 1.7;
    const radius = restRadius + (1 - arrived) ** 1.5 * 780;
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
}

function dotRadius(frame: number): number {
    // A squash as it lands on the mark
    const landing = interpolate(frame, [ORBIT[1] - 6, ORBIT[1], ORBIT[1] + 6, ORBIT[1] + 15], [1, 1.32, 0.88, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
    });
    // It shrinks to a pen tip on the way to the sentence, and sinks into the outline it has drawn
    const size = interpolate(frame, [WHIP[0], WHIP[1], TRACE[1], TRACE[1] + 6], [MARK_DOT_RADIUS, CARD_DOT_RADIUS, CARD_DOT_RADIUS, 2.5], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
    });
    // While it waits by the sentence it breathes on the beat
    const isWaiting = frame > WHIP[1] && frame < TRACE[0];
    const breath = isWaiting ? 1 + 0.14 * Math.sin(((frame - WHIP[1]) / atBar(0.5)) * Math.PI * 2) : 1;
    return size * landing * breath;
}

const LandingRing: React.FC<{ at: Point }> = ({ at }) => {
    const frame = useCurrentFrame();
    if (frame < ORBIT[1] || frame > ORBIT[1] + 30) {
        return null;
    }

    return (
        <circle
            cx={at.x}
            cy={at.y}
            r={tween(frame, [ORBIT[1], ORBIT[1] + 30], [MARK_DOT_RADIUS, 96], EASE_OUT)}
            fill="none"
            stroke={BLUE}
            strokeWidth={2}
            opacity={tween(frame, [ORBIT[1], ORBIT[1] + 30], [0.7, 0], EASE_OUT)}
        />
    );
};

// --- The cut ---

/** White opens from the line the button became. */
const Curtain: React.FC = () => {
    const frame = useCurrentFrame();
    const start = FLATTEN[1] - 2;
    if (frame < start) {
        return null;
    }

    const halfHeight = tween(frame, [start, CUT_DONE], [0, 640], EASE_IN);
    return (
        <AbsoluteFill>
            <div
                style={{
                    position: "absolute",
                    left: 0,
                    top: CUT_Y - halfHeight,
                    width: WIDTH,
                    height: halfHeight * 2,
                    backgroundColor: PAPER,
                }}
            />
            <div style={{ position: "absolute", left: 0, top: CUT_Y - 1, width: WIDTH, height: 2, backgroundColor: BLUE }} />
        </AbsoluteFill>
    );
};
