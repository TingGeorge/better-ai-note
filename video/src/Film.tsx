import { Audio } from "@remotion/media";
import { AbsoluteFill, Freeze, interpolate, staticFile, useCurrentFrame } from "remotion";
import { Backdrop, Card } from "./Bright";
import { CUT_DONE, DarkOpen, FIELD_BLACK } from "./DarkOpen";
import { aiAtWork, ArchitectureDemo, AstronomyDemo, ComputingDemo } from "./demos";
import { DarkReturn, EndCard, FlipLine, THEME_START, ThemeWindow } from "./End";
import { Grid } from "./Grid";
import { atBar, tween } from "./timing";
import { FONT_FAMILY } from "./type";

/** The whole film: 35 bars at 140 BPM, 60 seconds. */
export const FILM_FRAMES = atBar(35);

type Scene = {
    name: string;
    /** The film frame the stage arrives on this scene (the middle of the whip to it). */
    start: number;
    /** Where the scene sits on the stage. */
    x: number;
    y: number;
    content: React.ReactNode;
};

// The bright part is one big sheet of paper. Each scene has its place on it, and the camera whips
// from one to the next: right and up, right and down, so no two moves in a row look the same.
const SCENES: Scene[] = [
    { name: "astronomy", start: CUT_DONE, x: 0, y: 0, content: <AstronomyDemo /> },
    { name: "cardA", start: atBar(10.5), x: 2400, y: -760, content: <Card name="answers" start={atBar(10.5)} /> },
    { name: "computing", start: atBar(11.5), x: 4800, y: 0, content: <ComputingDemo /> },
    { name: "cardB", start: atBar(16.5), x: 7200, y: 760, content: <Card name="format" start={atBar(16.5)} /> },
    { name: "grid", start: atBar(17.5), x: 9600, y: 0, content: <Grid start={atBar(17.5)} /> },
    { name: "cardC", start: atBar(20), x: 12000, y: -760, content: <Card name="faster" start={atBar(20)} /> },
    { name: "architecture", start: atBar(21), x: 14400, y: 0, content: <ArchitectureDemo /> },
    { name: "cardD", start: atBar(26), x: 16800, y: 760, content: <Card name="edit" start={atBar(26)} /> },
    { name: "cardE", start: atBar(27.25), x: 19200, y: 0, content: <Card name="open" start={atBar(27.25)} /> },
    { name: "theme", start: THEME_START, x: 21600, y: -760, content: <ThemeWindow /> },
];
// Half the length of a whip, in frames
const WHIP = 18;
// How many moments of a whip one frame averages (a power of two), and how much of the frame's time they span
const SMEAR_MOMENTS = 32;
const SMEAR_SHUTTER = 200 / 360;

export const Film: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: FIELD_BLACK, fontFamily: FONT_FAMILY }}>
        <DarkOpen />
        <BrightStage />
        <Audio
            src={staticFile("music/playful-future-bass-60s.wav")}
            volume={(f) => interpolate(f, [0, 20], [0, 1], { extrapolateRight: "clamp" })}
        />
    </AbsoluteFill>
);

/** The bright part: paper, on which the app windows and the word cards sit. */
const BrightStage: React.FC = () => {
    const frame = useCurrentFrame();
    const { index, mix } = sceneAt(frame);
    const from = SCENES[Math.max(index - 1, 0)];
    const to = SCENES[index];
    const isWhipping = mix > 0 && mix < 1;

    return (
        <AbsoluteFill style={{ overflow: "hidden" }}>
            {frame > CUT_DONE ? <Backdrop from={backdropOf(from)} to={backdropOf(to)} mix={mix} ai={aiAtWork(frame)} /> : null}
            <DarkReturn />
            {/* Real motion blur, during a whip only: that many moments of a window are slow to draw */}
            {isWhipping ? (
                <Smear>
                    <Paper />
                </Smear>
            ) : (
                <Paper />
            )}
            <FlipLine />
            <EndCard />
        </AbsoluteFill>
    );
};

/**
 * Motion blur: the average of many moments of one frame's time. The moments are averaged two by
 * two, then those averages two by two, and so on. @remotion/motion-blur adds all of them at once,
 * each at 1/n: with 8-bit colour that rounds soft shadows into bands and shifts pastel colours.
 */
const Smear: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const frame = useCurrentFrame();

    const average = (first: number, count: number): React.ReactNode => {
        if (count === 1) {
            return <Freeze frame={frame + 1 - (SMEAR_SHUTTER * (first + 1)) / SMEAR_MOMENTS}>{children}</Freeze>;
        }

        const half = count / 2;
        return [first, first + half].map((from) => (
            <AbsoluteFill key={from} style={{ mixBlendMode: "plus-lighter", opacity: 0.5 }}>
                {average(from, half)}
            </AbsoluteFill>
        ));
    };

    return <AbsoluteFill style={{ isolation: "isolate" }}>{average(0, SMEAR_MOMENTS)}</AbsoluteFill>;
};

/** Where the stage camera is: the scene it is on or arriving at, and how far the whip to it has gone. */
function sceneAt(frame: number): { index: number; mix: number } {
    let index = 0;
    for (let i = 1; i < SCENES.length; i++) {
        if (frame >= SCENES[i].start - WHIP) {
            index = i;
        }
    }
    if (index === 0) {
        return { index, mix: 1 };
    }

    const start = SCENES[index].start;
    return { index, mix: tween(frame, [start - WHIP, start + WHIP], [0, 1]) };
}

const backdropOf = (scene: Scene): string => scene.name;

/** The sheet, moved under the camera, with the scenes that are in or near the frame. */
const Paper: React.FC = () => {
    const frame = useCurrentFrame();
    const { index, mix } = sceneAt(frame);
    const from = SCENES[Math.max(index - 1, 0)];
    const to = SCENES[index];
    const x = from.x + (to.x - from.x) * mix;
    const y = from.y + (to.y - from.y) * mix;

    return (
        <AbsoluteFill style={{ translate: `${-x}px ${-y}px` }}>
            {SCENES.map((scene, i) => {
                const isNear = i === index || (i === index - 1 && mix < 1);
                if (!isNear) {
                    return null;
                }
                return (
                    <AbsoluteFill key={scene.name} style={{ translate: `${scene.x}px ${scene.y}px` }}>
                        {scene.content}
                    </AbsoluteFill>
                );
            })}
        </AbsoluteFill>
    );
};
