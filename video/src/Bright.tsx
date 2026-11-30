import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { BLUE, PAPER } from "./DarkOpen";
import { EASE_GLIDE, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";
import { type TextStyle, useTextWidths } from "./type";

// The bright part's stage: paper with soft colour fields that change from scene to scene, and the
// word cards between the demos. On the cards the black marker is you and the blue dot is the AI.

const INK = "#101216";
const MUTED = "#9AA0AE";
const MARKER = "#16181D";

// --- The backdrop ---

/** One soft field of colour: where its middle is (as a share of the frame) and how far it reaches. */
export type Wash = {
    color: [number, number, number];
    x: number;
    y: number;
    radius: number;
};

const PERIWINKLE: Wash["color"] = [176, 190, 255];
const LILAC: Wash["color"] = [222, 204, 255];
const MINT: Wash["color"] = [186, 240, 220];
const PEACH: Wash["color"] = [255, 212, 188];
const LEMON: Wash["color"] = [255, 238, 172];
const PINK: Wash["color"] = [255, 204, 224];
const SKY: Wash["color"] = [186, 226, 255];

/** The washes of each scene, in film order. Every scene has three, so one scene can turn into the next. */
export const WASHES: Record<string, Wash[]> = {
    astronomy: [
        { color: PERIWINKLE, x: 0.92, y: 0.12, radius: 900 },
        { color: LILAC, x: 0.04, y: 0.92, radius: 820 },
        { color: PEACH, x: 0.7, y: 1.05, radius: 520 },
    ],
    cardA: [
        { color: MINT, x: 0.86, y: 0.86, radius: 900 },
        { color: PERIWINKLE, x: 0.1, y: 0.1, radius: 780 },
        { color: LEMON, x: 0.55, y: -0.1, radius: 520 },
    ],
    computing: [
        { color: PEACH, x: 0.06, y: 0.3, radius: 860 },
        { color: MINT, x: 0.96, y: 0.8, radius: 880 },
        { color: PINK, x: 0.6, y: -0.08, radius: 560 },
    ],
    cardB: [
        { color: LEMON, x: 0.12, y: 0.88, radius: 860 },
        { color: PINK, x: 0.9, y: 0.16, radius: 840 },
        { color: SKY, x: 0.5, y: 1.1, radius: 540 },
    ],
    grid: [
        { color: SKY, x: 0.04, y: 0.08, radius: 780 },
        { color: PEACH, x: 0.98, y: 0.94, radius: 800 },
        { color: MINT, x: 0.96, y: 0.04, radius: 620 },
    ],
    cardC: [
        { color: PERIWINKLE, x: 0.88, y: 0.9, radius: 900 },
        { color: PINK, x: 0.08, y: 0.14, radius: 760 },
        { color: LEMON, x: 0.45, y: 1.1, radius: 520 },
    ],
    architecture: [
        { color: SKY, x: 0.94, y: 0.2, radius: 900 },
        { color: LILAC, x: 0.06, y: 0.84, radius: 840 },
        { color: MINT, x: 0.4, y: -0.1, radius: 540 },
    ],
    cardD: [
        { color: MINT, x: 0.1, y: 0.86, radius: 880 },
        { color: LEMON, x: 0.92, y: 0.1, radius: 800 },
        { color: PERIWINKLE, x: 0.6, y: 1.1, radius: 520 },
    ],
    cardE: [
        { color: PERIWINKLE, x: 0.9, y: 0.84, radius: 940 },
        { color: LILAC, x: 0.08, y: 0.1, radius: 820 },
        { color: SKY, x: 0.5, y: -0.1, radius: 560 },
    ],
    theme: [
        { color: PERIWINKLE, x: 0.12, y: 0.2, radius: 980 },
        { color: LILAC, x: 0.9, y: 0.9, radius: 900 },
        { color: SKY, x: 0.6, y: 1.1, radius: 560 },
    ],
};

/**
 * Paper with three colour washes. `from` and `to` are scene names and `mix` is how far the stage
 * has moved from one to the other. `ai` (0 to 1) is the AI at work: a blue wash rises under the
 * window while it draws.
 */
export const Backdrop: React.FC<{ from: string; to: string; mix: number; ai: number }> = ({ from, to, mix, ai }) => {
    const frame = useCurrentFrame();
    const washes = WASHES[from].map((wash, i) => blendWash(wash, WASHES[to][i], mix));

    return (
        <AbsoluteFill style={{ backgroundColor: PAPER }}>
            {washes.map((wash, i) => {
                // Each wash wanders a little on its own slow cycle: the paper is never quite still
                const x = wash.x * WIDTH + 70 * Math.sin(frame / (71 + i * 19) + i * 2);
                const y = wash.y * HEIGHT + 50 * Math.cos(frame / (83 + i * 23) + i);
                return (
                    <AbsoluteFill
                        key={i}
                        style={{
                            background: `radial-gradient(circle ${wash.radius}px at ${x}px ${y}px, rgba(${wash.color.join(",")},0.62) 0%, rgba(${wash.color.join(",")},0) 100%)`,
                        }}
                    />
                );
            })}
            <AbsoluteFill
                style={{
                    background: `radial-gradient(ellipse 1100px 520px at 50% 108%, rgba(61,107,255,${(0.3 * ai).toFixed(3)}) 0%, rgba(61,107,255,0) 100%)`,
                }}
            />
            <AbsoluteFill
                style={{
                    backgroundImage: "radial-gradient(circle, rgba(15,16,21,0.07) 1.5px, transparent 1.6px)",
                    backgroundSize: "48px 48px",
                    backgroundPosition: `24px ${24 - frame * 0.2}px`,
                }}
            />
        </AbsoluteFill>
    );
};

function blendWash(from: Wash, to: Wash, mix: number): Wash {
    const between = (a: number, b: number) => a + (b - a) * mix;
    return {
        color: [between(from.color[0], to.color[0]), between(from.color[1], to.color[1]), between(from.color[2], to.color[2])].map(
            Math.round,
        ) as Wash["color"],
        x: between(from.x, to.x),
        y: between(from.y, to.y),
        radius: between(from.radius, to.radius),
    };
}

// --- The word cards ---

const CARD_STYLE: TextStyle = {
    size: 124,
    weight: 600,
    tracking: -0.035,
};
const LINE_HEIGHT = 160;
const CARD_LEFT = 260;
const LINE_1_TOP = HEIGHT / 2 - LINE_HEIGHT;
const SPACE = 0.26 * CARD_STYLE.size;
// Where Inter's baseline sits inside a line box of this size
const BASELINE = LINE_HEIGHT / 2 + CARD_STYLE.size * 0.355;

type Word = {
    text: string;
    muted?: boolean;
};

export type CardName = "answers" | "format" | "faster" | "edit" | "open";

const CARDS: Record<CardName, [Word[], Word[]]> = {
    answers: [[{ text: "It answers", muted: true }], [{ text: "on your canvas." }]],
    format: [[{ text: "You don't pick", muted: true }], [{ text: "the format." }]],
    faster: [[{ text: "Learn", muted: true }, { text: "faster." }], [{ text: "Work", muted: true }, { text: "smarter." }]],
    edit: [[{ text: "All yours", muted: true }], [{ text: "to", muted: true }, { text: "edit." }]],
    open: [[{ text: "Runs on", muted: true }, { text: "your Claude plan." }], [{ text: "Open source." }]],
};
const CARD_TEXTS = Object.values(CARDS).flatMap((lines) => lines.flatMap((line) => line.map((word) => word.text)));

type Placed = Word & {
    x: number;
    top: number;
    width: number;
};

/**
 * A card: two lines of large type, and one drawn accent that says who is acting. `start` is the
 * film frame the stage arrives on it.
 */
export const Card: React.FC<{ name: CardName; start: number }> = ({ name, start }) => {
    const widths = useTextWidths(CARD_TEXTS, CARD_STYLE);
    if (widths === null) {
        return null;
    }

    const lines = CARDS[name].map((line, row) => place(line, row, widths));
    return (
        <AbsoluteFill>
            {lines.flat().map((word) => (
                <CardWord key={word.text} word={word} name={name} start={start} />
            ))}
            <Accent name={name} start={start} lines={lines} />
        </AbsoluteFill>
    );
};

function place(line: Word[], row: number, widths: Record<string, number>): Placed[] {
    let x = CARD_LEFT;
    return line.map((word) => {
        const placed = { ...word, x, top: LINE_1_TOP + row * LINE_HEIGHT, width: widths[word.text] };
        x += widths[word.text] + SPACE;
        return placed;
    });
}

const CardWord: React.FC<{ word: Placed; name: CardName; start: number }> = ({ word, name, start }) => {
    const frame = useCurrentFrame();
    // "smarter." is written by the AI: it appears behind the blue dot as the dot underlines it
    const isWritten = name === "faster" && word.text === "smarter.";
    const written = isWritten ? tween(frame, [start + 52, start + 76], [0, 1], [0.4, 0, 0.2, 1]) : 1;
    // "edit." is picked up and moved, like anything on the canvas
    const nudge = name === "edit" && word.text === "edit." ? editNudge(frame, start) : 0;

    return (
        <span
            style={{
                position: "absolute",
                left: word.x + nudge,
                top: word.top,
                fontSize: CARD_STYLE.size,
                fontWeight: CARD_STYLE.weight,
                letterSpacing: `${CARD_STYLE.tracking}em`,
                lineHeight: `${LINE_HEIGHT}px`,
                whiteSpace: "nowrap",
                color: word.muted ? MUTED : INK,
                clipPath: `inset(0 ${(1 - written) * 100}% 0 0)`,
            }}
        >
            {word.text}
        </span>
    );
};

const editNudge = (frame: number, start: number): number =>
    interpolate(frame, [start + 44, start + 70, start + 84, start + 104], [0, 150, 150, 96], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: (t) => t * t * (3 - 2 * t),
    });

const Accent: React.FC<{ name: CardName; start: number; lines: Placed[][] }> = ({ name, start, lines }) => {
    const last = lines[1][lines[1].length - 1];
    const underY = (word: Placed) => word.top + BASELINE + 22;

    if (name === "answers") {
        return <DotUnderline from={last.x} to={last.x + last.width} y={underY(last)} start={start + 16} frames={34} />;
    }
    if (name === "format") {
        return <MarkerLoop word={last} start={start + 12} />;
    }
    if (name === "faster") {
        const faster = lines[0][1];
        return (
            <>
                <MarkerUnderline from={faster.x} to={faster.x + faster.width} y={underY(faster)} start={start + 14} />
                <DotUnderline from={last.x} to={last.x + last.width} y={underY(last)} start={start + 52} frames={24} />
            </>
        );
    }
    if (name === "edit") {
        return <SelectionBox word={last} start={start} />;
    }
    return <DotUnderline from={last.x} to={last.x + last.width} y={underY(last)} start={start + 40} frames={34} />;
};

/** The AI's line: the blue dot runs under the words, exact and straight, and carries on off the frame. */
const DotUnderline: React.FC<{ from: number; to: number; y: number; start: number; frames: number }> = ({
    from,
    to,
    y,
    start,
    frames,
}) => {
    const frame = useCurrentFrame();
    if (frame < start - 18) {
        return null;
    }

    // It comes in from the left edge, slows along the words, then leaves to the right
    const arrive = tween(frame, [start - 18, start], [-60, from], EASE_OUT);
    const along = tween(frame, [start, start + frames], [0, 1], [0.4, 0, 0.2, 1]);
    const leave = tween(frame, [start + frames + 6, start + frames + 30], [0, WIDTH], [0.7, 0, 0.84, 0]);
    const x = (frame < start ? arrive : from + (to - from) * along) + leave;
    const lineEnd = Math.min(x, to);

    return (
        <>
            {frame >= start ? (
                <div style={{ position: "absolute", left: from, top: y - 3.5, width: lineEnd - from, height: 7, borderRadius: 4, backgroundColor: BLUE }} />
            ) : null}
            <div
                style={{
                    position: "absolute",
                    left: x - 14,
                    top: y - 14,
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    backgroundColor: BLUE,
                }}
            />
        </>
    );
};

/** Your line: a marker stroke under the word, drawn by hand and not quite straight. */
const MarkerUnderline: React.FC<{ from: number; to: number; y: number; start: number }> = ({ from, to, y, start }) => {
    const frame = useCurrentFrame();
    const drawn = tween(frame, [start, start + 22], [0, 1], [0.4, 0, 0.3, 1]);
    if (drawn <= 0) {
        return null;
    }

    const width = to - from;
    const d = `M${from - 6} ${y + 2} Q${from + width * 0.3} ${y - 9} ${from + width * 0.6} ${y + 1} T${to + 10} ${y - 4}`;
    return (
        <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
            <path d={d} fill="none" stroke={MARKER} strokeWidth={8} strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - drawn} />
        </svg>
    );
};

/** Your line: a loop thrown round the words with a marker, overshooting where it closes. */
const MarkerLoop: React.FC<{ word: Placed; start: number }> = ({ word, start }) => {
    const frame = useCurrentFrame();
    const drawn = tween(frame, [start, start + 30], [0, 1], [0.4, 0, 0.3, 1]);
    if (drawn <= 0) {
        return null;
    }

    const cx = word.x + word.width / 2;
    const cy = word.top + LINE_HEIGHT / 2 + 6;
    const rx = word.width / 2 + 46;
    const ry = LINE_HEIGHT / 2 + 4;
    const d = `M${cx - rx * 0.86} ${cy - ry * 0.62} C${cx - rx * 0.2} ${cy - ry * 1.22} ${cx + rx * 1.12} ${cy - ry * 1.06} ${cx + rx} ${cy + ry * 0.06} C${cx + rx * 0.9} ${cy + ry * 1.16} ${cx - rx * 0.96} ${cy + ry * 1.2} ${cx - rx * 1.02} ${cy + ry * 0.1} C${cx - rx * 1.06} ${cy - ry * 0.7} ${cx - rx * 0.5} ${cy - ry * 1.06} ${cx - rx * 0.3} ${cy - ry * 1.0}`;
    return (
        <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
            <path d={d} fill="none" stroke={MARKER} strokeWidth={7} strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - drawn} />
        </svg>
    );
};

/** The app's own selection box round "edit.": it is selected, then dragged a little. */
const SelectionBox: React.FC<{ word: Placed; start: number }> = ({ word, start }) => {
    const frame = useCurrentFrame();
    const open = tween(frame, [start + 16, start + 34], [0, 1], EASE_GLIDE);
    if (open <= 0) {
        return null;
    }

    const nudge = editNudge(frame, start);
    const left = word.x + nudge - 14;
    const top = word.top + 14;
    const width = (word.width + 28) * open;
    const height = (LINE_HEIGHT - 20) * open;
    const corners = [
        [left, top],
        [left + width, top],
        [left, top + height],
        [left + width, top + height],
    ];
    return (
        <>
            <div style={{ position: "absolute", left, top, width, height, border: "3px solid #3C69FD", boxSizing: "border-box" }} />
            {open >= 1
                ? corners.map(([x, y], i) => (
                      <div
                          key={i}
                          style={{
                              position: "absolute",
                              left: x - 9,
                              top: y - 9,
                              width: 18,
                              height: 18,
                              borderRadius: 4,
                              backgroundColor: "#FFFFFF",
                              border: "3px solid #3C69FD",
                              boxSizing: "border-box",
                          }}
                      />
                  ))
                : null}
        </>
    );
};

/** A key as on a Mac keyboard, for the undo and redo beats. `start` is the frame it is pressed. */
export const Keys: React.FC<{ keys: string[]; start: number; x: number; y: number }> = ({ keys, start, x, y }) => {
    const frame = useCurrentFrame();
    if (frame < start - 10 || frame > start + 44) {
        return null;
    }

    // They rise from the bottom edge, dip when pressed, and drop away
    const rise = tween(frame, [start - 10, start], [140, 0], EASE_OUT) + tween(frame, [start + 32, start + 44], [0, 180], [0.7, 0, 0.84, 0]);
    const press = interpolate(frame, [start, start + 4, start + 12], [1, 0.9, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    const size = 92;
    const gap = 14;
    const total = keys.length * size + (keys.length - 1) * gap;

    return (
        <div style={{ position: "absolute", left: x - total / 2, top: y + rise, display: "flex", gap, scale: String(press) }}>
            {keys.map((key) => (
                <div
                    key={key}
                    style={{
                        width: size,
                        height: size,
                        borderRadius: 18,
                        backgroundColor: "#FFFFFF",
                        boxShadow: "0 0 0 1px rgba(16,18,22,0.14), 0 5px 0 rgba(16,18,22,0.16), 0 14px 30px rgba(16,18,22,0.14)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 44,
                        fontWeight: 500,
                        color: INK,
                    }}
                >
                    {key}
                </div>
            ))}
        </div>
    );
};
