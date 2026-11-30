import { Audio } from "@remotion/media";
import { AbsoluteFill, interpolate, staticFile } from "remotion";
import { AppWindowShot } from "./AppWindow";
import { DarkOpen, FIELD_BLACK } from "./DarkOpen";
import { atBar, FPS, MUSIC_START_SECONDS } from "./timing";
import { FONT_FAMILY } from "./type";

const END = atBar(8);

/** The first 8 bars of the film, as a look test: dark opening, the cut to white, the first demo's push-in. */
export const Sample: React.FC = () => (
    <AbsoluteFill style={{ backgroundColor: FIELD_BLACK, fontFamily: FONT_FAMILY }}>
        <DarkOpen />
        <AppWindowShot />
        <Audio
            src={staticFile("music/playful-future-bass.mp3")}
            trimBefore={Math.round(MUSIC_START_SECONDS * FPS)}
            volume={(f) => interpolate(f, [0, 20, END - 40, END], [0, 1, 1, 0], { extrapolateRight: "clamp" })}
        />
    </AbsoluteFill>
);
