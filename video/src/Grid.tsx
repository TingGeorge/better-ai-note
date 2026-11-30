import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import algebra from "../public/app/algebra-land/manifest.json";
import architecture from "../public/app/architecture-land/manifest.json";
import astronomy from "../public/app/astronomy-land/manifest.json";
import computing from "../public/app/computing-land/manifest.json";
import learning from "../public/app/learning-land/manifest.json";
import type { ShotManifest } from "./AppShot";
import { atBar, EASE_OUT, HEIGHT, tween, WIDTH } from "./timing";

// Six kinds of answer, landing one after another on the beat. Each cell is a real take of the
// app (capture/shots.mjs, the "-land" shots), cropped to what the AI put on the canvas.

const MARKER = "#16181D";
const LABEL = "#6F7584";

type Cell = {
    label: string;
    shot: string;
    manifest: ShotManifest;
    /** The part of the result to show, as shares of the result's rectangle: left, top, right, bottom. */
    part: [number, number, number, number];
    /** Extra room round that part, in window pixels: the homework beside the explanation, for one. */
    room?: [number, number, number, number];
};

const CELLS: Cell[] = [
    { label: "a table", shot: "astronomy-land", manifest: astronomy as ShotManifest, part: [0, 0, 0.345, 1] },
    { label: "a bar chart", shot: "astronomy-land", manifest: astronomy as ShotManifest, part: [0.44, 0, 1, 1] },
    { label: "a timeline", shot: "computing-land", manifest: computing as ShotManifest, part: [0, 0, 1, 1] },
    { label: "a diagram", shot: "architecture-land", manifest: architecture as ShotManifest, part: [0, 0, 1, 1] },
    { label: "a mind map", shot: "learning-land", manifest: learning as ShotManifest, part: [0, 0, 1, 1] },
    { label: "the fix, step by step", shot: "algebra-land", manifest: algebra as ShotManifest, part: [0, 0, 1, 1], room: [300, 120, 0, 0] },
];

const COLUMNS = 3;
const CELL_WIDTH = 540;
const CELL_HEIGHT = 360;
const GAP_X = 44;
const GAP_Y = 96;
const LEFT = (WIDTH - COLUMNS * CELL_WIDTH - (COLUMNS - 1) * GAP_X) / 2;
const TOP = (HEIGHT - 2 * CELL_HEIGHT - GAP_Y) / 2 - 24;
const PADDING = 22;
// Shown round the answer, in window pixels: hand-drawn lines overshoot their box a little
const BLEED = 8;
// One cell per beat
const BEAT = atBar(0.25);
// How long before its result lands a cell starts playing its take
const LEAD = 26;

/** `start`: the film frame the stage arrives on the grid. */
export const Grid: React.FC<{ start: number }> = ({ start }) => (
    <AbsoluteFill>
        {CELLS.map((cell, i) => (
            <GridCell key={cell.label} cell={cell} index={i} landAt={start + LEAD + 8 + i * BEAT} />
        ))}
    </AbsoluteFill>
);

const GridCell: React.FC<{ cell: Cell; index: number; landAt: number }> = ({ cell, index, landAt }) => {
    const frame = useCurrentFrame();
    const left = LEFT + (index % COLUMNS) * (CELL_WIDTH + GAP_X);
    const top = TOP + Math.floor(index / COLUMNS) * (CELL_HEIGHT + GAP_Y);
    const opensAt = landAt - LEAD - 12;
    const drawn = tween(frame, [opensAt, opensAt + 16], [0, 1], [0.4, 0, 0.3, 1]);
    if (drawn <= 0) {
        return null;
    }

    // The take plays so that its own landing falls on this cell's beat
    const { marks, frames, startFrame } = cell.manifest;
    const takeFrame = Math.min(Math.max(Math.floor(frame) - landAt + marks.landed - startFrame, 0), frames.length - 1);
    const picture = `app/${cell.shot}/p${String(frames[takeFrame]).padStart(4, "0")}.png`;
    const crop = cropOf(cell);
    const scale = Math.min((CELL_WIDTH - PADDING * 2) / crop.width, (CELL_HEIGHT - PADDING * 2) / crop.height);
    // The page opens inside its frame from the top, once the frame is drawn
    const shown = tween(frame, [opensAt + 10, opensAt + 24], [0, 1], EASE_OUT);
    const landed = tween(frame, [landAt, landAt + 12], [0, 1], EASE_OUT);

    return (
        <div style={{ position: "absolute", left, top, width: CELL_WIDTH, height: CELL_HEIGHT }}>
            <div
                style={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: 16,
                    overflow: "hidden",
                    backgroundColor: "#FFFFFF",
                    clipPath: `inset(0 0 ${(1 - shown) * 100}% 0 round 16px)`,
                }}
            >
                {/* Only the answer: the rest of the note would crowd the cell */}
                <div
                    style={{
                        position: "absolute",
                        left: (CELL_WIDTH - crop.width * scale) / 2 - BLEED * scale,
                        top: (CELL_HEIGHT - crop.height * scale) / 2 - BLEED * scale,
                        width: (crop.width + BLEED * 2) * scale,
                        height: (crop.height + BLEED * 2) * scale,
                        overflow: "hidden",
                    }}
                >
                    <Img
                        src={staticFile(picture)}
                        style={{
                            position: "absolute",
                            width: cell.manifest.window.width * scale,
                            height: cell.manifest.window.height * scale,
                            left: (BLEED - crop.x) * scale,
                            top: (BLEED - crop.y) * scale,
                        }}
                    />
                </div>
            </div>
            <HandFrame drawn={drawn} seed={index} />
            <div
                style={{
                    position: "absolute",
                    left: 4,
                    top: CELL_HEIGHT + 16,
                    fontSize: 30,
                    fontWeight: 500,
                    letterSpacing: "-0.01em",
                    color: LABEL,
                    clipPath: `inset(0 ${(1 - landed) * 100}% 0 0)`,
                }}
            >
                {cell.label}
            </div>
        </div>
    );
};

function cropOf(cell: Cell): { x: number; y: number; width: number; height: number } {
    const result = cell.manifest.rects?.result;
    if (!result) {
        throw new Error(`The take ${cell.shot} has no "result" rectangle: film it again with capture/shots.mjs`);
    }

    const [left, top, right, bottom] = cell.part;
    const [roomLeft, roomTop, roomRight, roomBottom] = cell.room ?? [0, 0, 0, 0];
    const x = result.x + result.width * left - roomLeft;
    const y = result.y + result.height * top - roomTop;
    return {
        x,
        y,
        width: result.x + result.width * right + roomRight - x,
        height: result.y + result.height * bottom + roomBottom - y,
    };
}

/** The cell's frame, drawn by hand with a marker: each one a little different. */
const HandFrame: React.FC<{ drawn: number; seed: number }> = ({ drawn, seed }) => {
    const w = CELL_WIDTH;
    const h = CELL_HEIGHT;
    // Small offsets that differ from cell to cell, so no two frames are the same drawing
    const j = (n: number) => ((seed * 7 + n * 13) % 9) - 4;
    const d = `M${j(1)} ${6 + j(2)} Q${w * 0.5} ${-6 + j(3)} ${w + j(4)} ${j(5)} Q${w + 8 + j(6)} ${h * 0.5} ${w + j(7)} ${h + j(8)} Q${w * 0.5} ${h + 7 + j(9)} ${j(10)} ${h + j(11)} Q${-8 + j(12)} ${h * 0.5} ${2 + j(13)} ${-10 + j(14)}`;

    return (
        <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
            <path
                d={d}
                fill="none"
                stroke={MARKER}
                strokeWidth={4}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
                strokeDasharray="1 2"
                strokeDashoffset={1 - drawn}
            />
        </svg>
    );
};
