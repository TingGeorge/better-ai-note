import { Easing, interpolate } from "remotion";

// The film is cut to the music: "Playful Future Bass" is 140 BPM, so 60 s is exactly 35 bars.

export const FPS = 60;
export const WIDTH = 1920;
export const HEIGHT = 1080;

const BPM = 140;
const BEATS_PER_BAR = 4;
const BAR_SECONDS = (60 / BPM) * BEATS_PER_BAR;

// The track's first downbeat is 0.032 s in and its loud part enters on its bar 8. The film
// starts on the track's bar 4, so that entry lands on the film's bar 4 (the wipe to white).
export const MUSIC_START_SECONDS = 4 * BAR_SECONDS + 0.032;

/** Frame of a position in bars (fractions allowed: 4.25 is one beat into bar 4). From time, never from a rounded bar length. */
export const atBar = (bar: number): number => Math.round(bar * BAR_SECONDS * FPS);

// Measured from Google's AI Mode film (the Lens phone expanding): slow in, very fast middle, long settle
export const EASE_GLIDE: [number, number, number, number] = [0.616, 0.073, 0.029, 0.941];
// The app's own --ease-out
export const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
export const EASE_IN: [number, number, number, number] = [0.7, 0, 0.84, 0];

type Bezier = [number, number, number, number];

/** One eased move of a value between two frames, held before and after. */
export const tween = (frame: number, range: [number, number], values: [number, number], bezier: Bezier = EASE_GLIDE): number =>
    interpolate(frame, range, values, {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.bezier(...bezier),
    });
