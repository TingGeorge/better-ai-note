import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import theme from "../public/app/theme/manifest.json";
import { AppShot, type Camera, type ShotManifest, TrafficLights } from "./AppShot";
import { BLUE, CORNER_PATH, DarkBackdrop, FIELD_RADIUS, Grain, INK } from "./DarkOpen";
import { atBar, EASE_GLIDE, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";
import { type TextStyle, useTextWidths } from "./type";

// The last eleven seconds. The note switches to the app's dark theme and the dark stage returns
// behind it; the window folds back into the line it came from; the line becomes the dot, the
// corner is drawn beside it, and the two become the icon.

const THEME = theme as ShotManifest;
const glide = Easing.bezier(...EASE_GLIDE);

/** The stage arrives on the window, tight on its status bar. */
export const THEME_START = atBar(28.5);
/** The music drops to its outro: the theme flips. */
const FLIP = atBar(29);
const FLIP_FRAMES = 34;
/** The window starts folding away. */
const FOLD = atBar(31);
const FOLDED = FOLD + 40;
const DOT_AT = FOLD + 66;
const CORNER: [number, number] = [FOLD + 64, FOLD + 104];
const TILE: [number, number] = [FOLD + 100, FOLD + 136];
const LOCKUP: [number, number] = [FOLD + 132, FOLD + 176];
const SLOGAN_AT = FOLD + 178;

// The mark, in its own 100-unit box (see DarkOpen)
const MARK_MIDDLE = 50.25;
const MARK_SCALE = 2.6;
const MARK_DOT_OFFSET = (62 - MARK_MIDDLE) * MARK_SCALE;
const MARK_DOT_RADIUS = 7.5 * MARK_SCALE;
// The icon is a paper tile 100 units across, drawn at the mark's scale
const TILE_SIZE = 82 * MARK_SCALE;

const NAME = "Invic";
const NAME_STYLE: TextStyle = {
    size: 132,
    weight: 600,
    tracking: -0.04,
};
const NAME_PREFIXES = NAME.split("").map((_, i) => NAME.slice(0, i + 1));
const SLOGAN = "Side by side, on one canvas.";
const SLOGAN_STYLE: TextStyle = {
    size: 56,
    weight: 500,
    tracking: -0.02,
};
const SLOGAN_TEXTS = [SLOGAN];
const LOCKUP_Y = HEIGHT / 2 - 60;

function themeCamera(frame: number): Camera {
    const { width, height } = THEME.window;
    const status = THEME.rects?.status;
    if (!status) {
        throw new Error('The theme take has no "status" rectangle: film it again with capture/shots.mjs');
    }

    const onStatus = { x: status.x + status.width / 2 - 60, y: status.y + status.height / 2 - 70 };
    const keys = [THEME_START, FLIP, FLIP + 70, FOLD];
    const along = (values: number[]) =>
        interpolate(frame, keys, values, { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: [Easing.linear, glide, Easing.linear] });
    return {
        zoom: along([3.3, 3.4, 1.0, 1.05]),
        x: along([onStatus.x, onStatus.x, width / 2, width / 2]),
        y: along([onStatus.y, onStatus.y, height / 2, height / 2]),
    };
}

/** Where the dark side ends on screen: it sweeps across the whole frame from the left. */
const flipEdgeOnScreen = (frame: number): number => tween(frame, [FLIP, FLIP + FLIP_FRAMES], [-60, WIDTH + 60], [0.5, 0, 0.2, 1]);

/** The same edge inside the window, in window pixels. */
function flipEdge(frame: number): number {
    const camera = themeCamera(frame);
    return (flipEdgeOnScreen(frame) - WIDTH / 2) / camera.zoom + camera.x;
}

/** The window: light, then dark from the left, then folding shut. It is a scene on the bright stage until the flip. */
export const ThemeWindow: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame >= FOLDED) {
        return null;
    }

    const camera = themeCamera(frame);
    const { width, height } = THEME.window;
    const fold = tween(frame, [FOLD, FOLDED], [0, height / 2], EASE_GLIDE);
    const closed = { above: fold, below: fold, edge: frame >= FOLD ? 1 : 0 };
    const dark = `app/theme/p${String(THEME.frames[THEME.frames.length - 1]).padStart(4, "0")}.png`;
    const edge = flipEdge(frame);

    return (
        <AbsoluteFill>
            <AppShot name="theme" manifest={THEME} camera={camera} closed={closed} edgeColor={BLUE} still={0} />
            {/* The dark theme, over the light one, as far as the sweep has come */}
            {frame >= FLIP ? (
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
                            top: fold,
                            width: Math.min(Math.max(edge, 0), width),
                            height: height - fold * 2,
                            overflow: "hidden",
                            borderRadius: 14,
                        }}
                    >
                        <div style={{ position: "absolute", left: 0, top: -fold, width, height }}>
                            <Img src={staticFile(dark)} style={{ position: "absolute", left: 0, top: 0, width, height }} />
                            <TrafficLights />
                        </div>
                    </div>
                </div>
            ) : null}
        </AbsoluteFill>
    );
};

/** The dark stage coming back behind the window, with the sweep; later the whole frame. */
export const DarkReturn: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame < FLIP) {
        return null;
    }

    const edge = Math.min(flipEdgeOnScreen(frame), WIDTH);
    // The gradient's dark corner drifts along the top, and the indigo breathes on the outro's bars
    const breath = 1 + 0.05 * Math.sin(((frame - FLIP) / atBar(2)) * Math.PI * 2);
    const settle = tween(frame, [FOLD, FOLD + 120], [0, 1], EASE_GLIDE);
    const field = {
        x: 200 + 420 * settle + 50 * Math.sin(frame / 59),
        y: -80 + 40 * Math.cos(frame / 71),
        radius: FIELD_RADIUS * (1.15 - 0.2 * settle) * breath,
    };
    // Colour gathers on the mark as it forms: warm from the left, cool from the right
    const warm = tween(frame, CORNER, [0.1, 0.26], EASE_OUT);
    const cool = tween(frame, [FLIP, FLIP + 60], [0, 0.22], EASE_OUT);

    return (
        <AbsoluteFill style={{ clipPath: `inset(0 ${WIDTH - edge}px 0 0)` }}>
            <DarkBackdrop
                field={field}
                washes={[
                    { color: "255,118,84", x: WIDTH * 0.24 + 60 * Math.sin(frame / 61), y: HEIGHT * 0.7, radius: 660, strength: warm },
                    { color: "58,198,255", x: WIDTH * 0.8 + 70 * Math.cos(frame / 49), y: HEIGHT * 0.34, radius: 620, strength: cool },
                    { color: "172,92,255", x: WIDTH * 0.52, y: HEIGHT * 1.02, radius: 700, strength: 0.14 },
                ]}
            />
            <Grain />
        </AbsoluteFill>
    );
};

/** The blue line that carries the flip across the frame. */
export const FlipLine: React.FC = () => {
    const frame = useCurrentFrame();
    if (frame < FLIP || frame > FLIP + FLIP_FRAMES + 2) {
        return null;
    }

    const x = flipEdgeOnScreen(frame);
    return <div style={{ position: "absolute", left: x - 1.5, top: 0, width: 3, height: HEIGHT, backgroundColor: BLUE }} />;
};

/** The end card: the line the window became turns into the dot, the corner is drawn, the icon forms, then the name and the line. */
export const EndCard: React.FC = () => {
    const frame = useCurrentFrame();
    const nameWidths = useTextWidths(NAME_PREFIXES, NAME_STYLE);
    const sloganWidths = useTextWidths(SLOGAN_TEXTS, SLOGAN_STYLE);
    if (frame < FOLDED - 6 || nameWidths === null || sloganWidths === null) {
        return null;
    }

    // The lockup: icon tile, then the name
    const nameWidth = nameWidths[NAME];
    const lockupLeft = (WIDTH - (TILE_SIZE + 44 + nameWidth)) / 2;
    const settled = tween(frame, LOCKUP, [0, 1]);
    const markX = WIDTH / 2 + (lockupLeft + TILE_SIZE / 2 - WIDTH / 2) * settled;
    const markY = HEIGHT / 2 + (LOCKUP_Y - HEIGHT / 2) * settled;
    const push = 1 + 0.035 * tween(frame, [LOCKUP[1], atBar(35)], [0, 1], [0.3, 0, 0.7, 1]);

    return (
        <AbsoluteFill style={{ scale: String(push) }}>
            <FoldLine markX={markX} markY={markY} />
            <IconMark markX={markX} markY={markY} />
            <EndName left={lockupLeft + TILE_SIZE + 44} tileRight={markX + TILE_SIZE / 2} widths={nameWidths} />
            <Slogan width={sloganWidths[SLOGAN]} />
        </AbsoluteFill>
    );
};

/** The folded window is a blue line: it draws in from both ends until only the dot is left. */
const FoldLine: React.FC<{ markX: number; markY: number }> = ({ markX, markY }) => {
    const frame = useCurrentFrame();
    if (frame < FOLDED - 6 || frame > DOT_AT) {
        return null;
    }

    const half = (THEME.window.width * 1.05) / 2;
    const dotX = markX + MARK_DOT_OFFSET;
    const dotY = markY + MARK_DOT_OFFSET;
    const shrink = tween(frame, [FOLDED - 4, DOT_AT], [0, 1], [0.5, 0, 0.2, 1]);
    const left = WIDTH / 2 - half + (dotX - (WIDTH / 2 - half)) * shrink;
    const right = WIDTH / 2 + half + (dotX - (WIDTH / 2 + half)) * shrink;
    const y = HEIGHT / 2 + (dotY - HEIGHT / 2) * shrink;
    const thickness = 2 + (MARK_DOT_RADIUS * 2 - 2) * tween(frame, [DOT_AT - 18, DOT_AT], [0, 1], EASE_OUT);

    return (
        <div
            style={{
                position: "absolute",
                left: left - thickness / 2,
                top: y - thickness / 2,
                width: right - left + thickness,
                height: thickness,
                borderRadius: thickness / 2,
                backgroundColor: BLUE,
            }}
        />
    );
};

/** The dot, the corner drawn beside it by hand, and the paper tile that makes them the icon. */
const IconMark: React.FC<{ markX: number; markY: number }> = ({ markX, markY }) => {
    const frame = useCurrentFrame();
    if (frame < DOT_AT) {
        return null;
    }

    const tile = tween(frame, TILE, [0, 1], EASE_GLIDE);
    const size = 100 * MARK_SCALE;
    // A little squash as the line lands as the dot
    const landing = interpolate(frame, [DOT_AT, DOT_AT + 6, DOT_AT + 16], [1.3, 0.9, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    // On the paper tile the corner is ink black, as in the icon
    const onPaper = tween(frame, [TILE[0] + 8, TILE[1] - 6], [0, 1]);
    const corner = mix(INK, "#16181D", onPaper);

    return (
        <>
            <div
                style={{
                    position: "absolute",
                    left: markX - TILE_SIZE / 2,
                    top: markY - TILE_SIZE / 2,
                    width: TILE_SIZE,
                    height: TILE_SIZE,
                    borderRadius: TILE_SIZE * 0.235,
                    background: "linear-gradient(180deg, #FFFFFF 0%, #E6E5E1 100%)",
                    boxShadow: "0 18px 50px rgba(0,0,0,0.35)",
                    scale: String(tile),
                }}
            />
            <svg
                viewBox="0 0 100 100"
                style={{ position: "absolute", left: markX - MARK_MIDDLE * MARK_SCALE, top: markY - MARK_MIDDLE * MARK_SCALE, width: size, height: size, overflow: "visible" }}
            >
                {frame >= CORNER[0] ? (
                    <path
                        d={CORNER_PATH}
                        fill="none"
                        stroke={corner}
                        strokeWidth={8}
                        strokeLinecap="round"
                        pathLength={1}
                        strokeDasharray="1 2"
                        strokeDashoffset={1 - tween(frame, CORNER, [0, 1], [0.45, 0, 0.2, 1])}
                    />
                ) : null}
                <circle cx={62} cy={62} r={7.5 * landing} fill={BLUE} />
            </svg>
        </>
    );
};

function mix(from: string, to: string, amount: number): string {
    const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mixed = [0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * amount));
    return `rgb(${mixed.join(",")})`;
}

/** The name, dealt out from behind the icon as in the opening. */
const EndName: React.FC<{ left: number; tileRight: number; widths: Record<string, number> }> = ({ left, tileRight, widths }) => {
    const frame = useCurrentFrame();
    if (frame < LOCKUP[0]) {
        return null;
    }

    const clipLeft = tileRight + 10;
    const lineHeight = 172;
    return (
        <div
            style={{
                position: "absolute",
                left: clipLeft,
                top: LOCKUP_Y - lineHeight / 2 - 4,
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
            {NAME.split("").map((letter, i) => {
                const letterLeft = i === 0 ? 0 : widths[NAME_PREFIXES[i - 1]];
                const letterWidth = widths[NAME_PREFIXES[i]] - letterLeft;
                const order = NAME.length - 1 - i;
                const start = LOCKUP[0] + 6 + order * 3;
                const hidden = tileRight - letterWidth - 10;
                const rest = left + letterLeft;
                const x = hidden + (rest - hidden) * tween(frame, [start, start + 34], [0, 1], EASE_OUT);
                return (
                    <span key={i} style={{ position: "absolute", left: x - clipLeft, top: 0 }}>
                        {letter}
                    </span>
                );
            })}
        </div>
    );
};

/** The line, and under it the two of you side by side: your stroke and the AI's, drawn together. */
const Slogan: React.FC<{ width: number }> = ({ width }) => {
    const frame = useCurrentFrame();
    if (frame < SLOGAN_AT) {
        return null;
    }

    const left = (WIDTH - width) / 2;
    const top = LOCKUP_Y + 150;
    const written = tween(frame, [SLOGAN_AT, SLOGAN_AT + 40], [0, 1], [0.4, 0, 0.2, 1]);
    const drawn = tween(frame, [SLOGAN_AT + 30, SLOGAN_AT + 70], [0, 1], [0.4, 0, 0.2, 1]);
    const y = top + 96;
    const hand = `M${left - 4} ${y + 2} Q${left + width * 0.28} ${y - 7} ${left + width * 0.55} ${y + 1} T${left + width + 6} ${y - 3}`;
    const dotX = left + width * drawn;

    return (
        <>
            <div
                style={{
                    position: "absolute",
                    left,
                    top,
                    fontSize: SLOGAN_STYLE.size,
                    fontWeight: SLOGAN_STYLE.weight,
                    letterSpacing: `${SLOGAN_STYLE.tracking}em`,
                    lineHeight: "72px",
                    whiteSpace: "nowrap",
                    color: "rgba(244,244,242,0.86)",
                    clipPath: `inset(0 ${(1 - written) * 100}% 0 0)`,
                }}
            >
                {SLOGAN}
            </div>
            {drawn > 0 ? (
                <>
                    <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
                        <path d={hand} fill="none" stroke={INK} strokeWidth={5} strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - drawn} />
                    </svg>
                    <div style={{ position: "absolute", left, top: y + 14, width: width * drawn, height: 5, borderRadius: 3, backgroundColor: BLUE }} />
                    <div
                        style={{
                            position: "absolute",
                            left: dotX - 10,
                            top: y + 16.5 - 10,
                            width: 20,
                            height: 20,
                            borderRadius: "50%",
                            backgroundColor: BLUE,
                        }}
                    />
                </>
            ) : null}
        </>
    );
};
