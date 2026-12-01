import { AbsoluteFill, Freeze, useCurrentFrame } from "remotion";

// How many moments of a frame's time are averaged (a power of two), and how much of that time they span
const MOMENTS = 32;
const SHUTTER = 200 / 360;

/**
 * Motion blur: the average of many moments of one frame's time. The moments are averaged two by
 * two, then those averages two by two, and so on. @remotion/motion-blur adds all of them at once,
 * each at 1/n: with 8-bit colour that rounds soft shadows into bands and shifts pastel colours.
 */
export const Smear: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const frame = useCurrentFrame();

    const average = (first: number, count: number): React.ReactNode => {
        if (count === 1) {
            return <Freeze frame={frame + 1 - (SHUTTER * (first + 1)) / MOMENTS}>{children}</Freeze>;
        }

        const half = count / 2;
        return [first, first + half].map((from) => (
            <AbsoluteFill key={from} style={{ mixBlendMode: "plus-lighter", opacity: 0.5 }}>
                {average(from, half)}
            </AbsoluteFill>
        ));
    };

    return <AbsoluteFill style={{ isolation: "isolate" }}>{average(0, MOMENTS)}</AbsoluteFill>;
};
