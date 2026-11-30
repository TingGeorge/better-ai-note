"""Frame checker for rendered videos.

Finds three kinds of defect and exits non-zero when any is found:
1. one-frame blips: content that one frame has (or lacks) and both neighbours do not,
2. repeated frames inside a move,
3. a one-frame disturbance that comes back every 3-12 frames.

Usage:
    python3 -I check-frames.py <video.mp4>
    python3 -I check-frames.py --self-test
"""

import math
import statistics
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

FIXTURE = Path(__file__).parent / "fixtures" / "known-bad-stray-line.mp4"

# ffmpeg averages every row over 32 side-by-side bands (60 px each at 1920 wide), so a thin
# horizontal line keeps its full contrast and Python reads 32 numbers per row, not 1920.
BAND_COUNT = 32

# A hairline that drifts by a fraction of a pixel per frame changes its single brightest row from
# frame to frame but not the sum over a few rows, so rows are averaged 5 at a time.
SMOOTH_ROWS = 5

# A thin edge that moves is "new" in every row it reaches. It is not a blip when the neighbour
# frames differ from each other within this many rows, so this is the fastest vertical motion
# (px per frame) that stays quiet.
MOTION_REACH_ROWS = 96

# Blip strength is luma, averaged over SMOOTH_ROWS rows and held across 3 adjacent bands.
# The fixture's stray line scores 60-145; every other frame of the fixture scores 9 or less.
BLIP_MIN_STRENGTH = 16

# Blips taller than this are reported as "tall": a flash or a missing picture, not a line.
THIN_MAX_ROWS = 16

# A move changes this share of the picture's cells in every frame around the one under test.
# Camera moves in the fixture change 4-30 % of the cells per frame; typing, a caret, a pointer
# or a small flashing element change under 1 %, so a pause between two typed characters
# is not a repeat.
MOVE_MIN_CHANGED_SHARE = 0.03
# "Difference" is the mean absolute luma change from the previous frame (0-255). An encoded
# repeat inside a move kept 1-9 % of its neighbours' difference in a synthetic test.
REPEAT_MAX_RATIO = 0.15

# Period 2 is absent: when every other frame is disturbed, every difference is equally large
# and nothing is periodic in it. Those frames are one-frame blips instead.
PERIODS = range(3, 13)
PERIOD_WINDOW = 120
PERIOD_MIN_REPEATS = 5
# Both must hold. The fixture's stray line gives 0.64 and 127 times the noise; the clean
# sample render and clean synthetic zooms gave no finding. The two floors themselves are guesses.
PERIOD_MIN_STRENGTH = 0.02
PERIOD_MIN_NOISE_RATIO = 4
# A multiple of the true period responds as strongly as the period itself, a divisor of it
# at most half as strongly.
PERIOD_SHARE_OF_STRONGEST = 0.65

BLIP_LINES_SHOWN = 8


@dataclass
class Blip:
    first_row: int
    last_row: int
    left: int
    right: int
    strength: int


@dataclass
class PeriodicDisturbance:
    period: int
    phase: int
    first_frame: int
    last_frame: int
    strength: float
    noise_ratio: float


@dataclass
class Findings:
    frame_count: int
    blips: dict[int, list[Blip]]
    repeats: list[int]
    periodic: list[PeriodicDisturbance]


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2

    if sys.argv[1] == "--self-test":
        self_test()
        return 0

    video = Path(sys.argv[1])
    if not video.is_file():
        print(f"No such video: {video}")
        return 2

    findings = check_video(video)
    print_report(video, findings)

    has_defect = bool(findings.blips or findings.repeats or findings.periodic)
    return 1 if has_defect else 0


def self_test() -> None:
    findings = check_video(FIXTURE)

    for frame in (442, 448, 454, 460):
        assert frame in findings.blips, f"stray line not flagged at frame {frame}"
        rows = [(blip.first_row, blip.last_row) for blip in findings.blips[frame]]
        assert any(first <= 669 <= last for first, last in rows), f"frame {frame}: wrong rows {rows}"
    for frame in range(443, 448):
        assert frame not in findings.blips, f"clean frame {frame} flagged: {findings.blips[frame]}"

    assert findings.repeats == [], f"fixture has no repeated frame, got {findings.repeats}"
    paused = [1.0, 1.0, 1.0, 0.05, 2.0, 1.0, 1.0]
    assert find_repeats(paused, [0.2] * 7) == [3], "a pause inside a camera move is a repeat"
    assert find_repeats(paused, [0.001] * 7) == [], "a pause between typed characters is not"

    periods = [(found.period, found.phase) for found in findings.periodic]
    assert periods == [(6, 442 % 6)], f"expected the stray line's period 6, got {periods}"

    print("self-test passed")


def check_video(video: Path) -> Findings:
    width, row_count = probe_size(video)
    image_size = BAND_COUNT * row_count
    command = [
        "ffmpeg", "-v", "error", "-nostdin", "-i", str(video),
        "-filter_complex", build_filter_graph(row_count),
        "-map", "[measured]", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ]

    blips: dict[int, list[Blip]] = {}
    differences: list[float] = []
    changed_shares: list[float] = []
    with subprocess.Popen(command, stdout=subprocess.PIPE) as ffmpeg:
        # Output picture i describes video frame i - 1: the graph delays the frame under test
        # by one so that its next frame is available. Picture 0 is padding.
        ffmpeg.stdout.read(2 * image_size)
        while True:
            measured = ffmpeg.stdout.read(2 * image_size)
            if len(measured) < 2 * image_size:
                break

            frame = len(differences)
            blip_image = measured[:image_size]
            difference_image = measured[image_size:]

            differences.append(sum(difference_image) / image_size)
            changed_shares.append(1 - difference_image.count(0) / image_size)
            if max(blip_image) >= BLIP_MIN_STRENGTH:
                blips[frame] = find_blips(blip_image, width)

    if ffmpeg.returncode != 0:
        raise RuntimeError(f"ffmpeg failed on {video} (exit {ffmpeg.returncode})")

    return Findings(
        frame_count=len(differences),
        blips=blips,
        repeats=find_repeats(differences, changed_shares),
        periodic=find_periodic(differences),
    )


def probe_size(video: Path) -> tuple[int, int]:
    command = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=p=0", str(video),
    ]
    probed = subprocess.run(command, capture_output=True, text=True, check=True)
    width, height = probed.stdout.strip().split(",")[:2]
    return int(width), int(height)


def build_filter_graph(row_count: int) -> str:
    """One output picture per frame: the blip image stacked on top of the difference image.

    Both are BAND_COUNT wide and row_count tall. With prev, cur and next the band images of three
    frames in a row, a cell of the blip image is how far cur lies outside the range between prev
    and next (brighter than both or darker than both, so extra and missing content count alike),
    minus the most prev and next disagree anywhere within MOTION_REACH_ROWS of that cell,
    and then the weakest of 3 adjacent bands.

    ponytail: the mask is every change between prev and next, so a high-contrast edge that moves
    within reach hides a blip in that band, although only moving thin lines need hiding.
    Upgrade: mask with the blips of the two neighbour frames instead.
    """
    box = " ".join(["1"] * SMOOTH_ROWS)
    bands = f"scale={BAND_COUNT}:{row_count}:flags=area"
    steps = [
        # A cloned last frame gives the real last frame a "next" to be compared with
        "[0:v]format=gray,tpad=stop=1:stop_mode=clone,split[for_bands][for_difference]",
        # threads=1: ffmpeg 9.0.2's column convolution gives different pictures from run to run
        # when it is slice-threaded, which showed up as random blips
        f"[for_bands]{bands},convolution=0m='{box}':0rdiv={1 / SMOOTH_ROWS}:0mode=column:threads=1,"
        "split=3[next][cur_early][prev_early]",
        "[cur_early]tpad=start=1:start_mode=clone,split[cur_a][cur_b]",
        "[prev_early]tpad=start=2:start_mode=clone,split[prev_a][prev_b]",
        "[next]split[next_a][next_b]",
        "[prev_a][next_a]blend=all_mode=lighten:shortest=1,split[brighter_a][brighter_b]",
        "[prev_b][next_b]blend=all_mode=darken:shortest=1,split[darker_a][darker_b]",

        "[cur_a][brighter_a]blend=all_mode=subtract:shortest=1[above_both]",
        "[darker_a][cur_b]blend=all_mode=subtract:shortest=1[below_both]",
        "[above_both][below_both]blend=all_mode=lighten:shortest=1[outside]",

        "[brighter_b][darker_b]blend=all_mode=difference:shortest=1[disagreement]",
        f"color=white:s=1x{2 * MOTION_REACH_ROWS + 1},format=gray,trim=end_frame=1[reach]",
        "[disagreement][reach]morpho=mode=dilate:structure=first[disagreement_nearby]",

        # coordinates=24 is the left and right neighbour: keep the weakest of 3 adjacent bands,
        # so a pointer or a caret, which fills one or two bands, cannot count
        "[outside][disagreement_nearby]blend=all_mode=subtract:shortest=1,erosion=coordinates=24[blips]",

        # tblend stamps a difference with the later frame's time; one more frame of delay puts
        # it on the same output picture as that frame's blip image
        f"[for_difference]tblend=all_mode=difference,{bands},tpad=start=1:start_mode=clone[differences]",
        "[blips][differences]vstack=shortest=1[measured]",
    ]
    return ";".join(steps)


def find_blips(blip_image: bytes, width: int) -> list[Blip]:
    band_width = width // BAND_COUNT
    row_count = len(blip_image) // BAND_COUNT

    blips: list[Blip] = []
    for row in range(row_count):
        bands = blip_image[row * BAND_COUNT:(row + 1) * BAND_COUNT]
        strength = max(bands)
        if strength < BLIP_MIN_STRENGTH:
            continue

        # The 3-band erosion in the graph took one band off each end of the run
        marked = [band for band, value in enumerate(bands) if value >= BLIP_MIN_STRENGTH]
        left = max(0, (marked[0] - 1) * band_width)
        right = min(width, (marked[-1] + 2) * band_width)

        continues_previous_row = bool(blips) and blips[-1].last_row == row - 1
        if not continues_previous_row:
            blips.append(Blip(row, row, left, right, strength))
            continue

        blip = blips[-1]
        blip.last_row = row
        blip.left = min(blip.left, left)
        blip.right = max(blip.right, right)
        blip.strength = max(blip.strength, strength)

    return blips


def find_repeats(differences: list[float], changed_shares: list[float]) -> list[int]:
    repeats: list[int] = []
    for frame in range(2, len(differences) - 2):
        # Two frames on each side: the frames next to a hold's first or last frame are
        # still part of the hold on one side
        around = [frame - 2, frame - 1, frame + 1, frame + 2]
        is_inside_move = min(changed_shares[other] for other in around) >= MOVE_MIN_CHANGED_SHARE

        slowest_around = min(differences[other] for other in around)
        is_repeat = differences[frame] <= REPEAT_MAX_RATIO * slowest_around
        if is_inside_move and is_repeat:
            repeats.append(frame)

    return repeats


def find_periodic(differences: list[float]) -> list[PeriodicDisturbance]:
    # How much more a frame differs from its previous frame than the frames two away do.
    # Two away, so that the other half of an appear-then-vanish pair is not used as the baseline.
    bumps = [0.0] * len(differences)
    for frame in range(2, len(differences) - 2):
        baseline = (differences[frame - 2] + differences[frame + 2]) / 2
        bumps[frame] = differences[frame] - baseline

    # Something that is there for one frame bumps that frame and the next one. A change that
    # stays (a typed character, a cut) bumps one frame only and drops out here.
    one_frame_events = [min(bumps[frame], bumps[frame + 1]) for frame in range(len(bumps) - 1)]

    last_start = max(0, len(one_frame_events) - PERIOD_WINDOW)
    starts = sorted({*range(0, last_start + 1, PERIOD_WINDOW // 2), last_start})

    found: list[PeriodicDisturbance] = []
    for start in starts:
        window = one_frame_events[start:start + PERIOD_WINDOW]
        disturbance = strongest_period(window, start)
        if disturbance is None:
            continue

        previous = found[-1] if found else None
        is_same_disturbance = (
            previous is not None
            and (previous.period, previous.phase) == (disturbance.period, disturbance.phase)
            and disturbance.first_frame <= previous.last_frame + 1
        )
        if not is_same_disturbance:
            found.append(disturbance)
            continue

        previous.last_frame = disturbance.last_frame
        previous.strength = max(previous.strength, disturbance.strength)
        previous.noise_ratio = max(previous.noise_ratio, disturbance.noise_ratio)

    return found


def strongest_period(window: list[float], start: int) -> PeriodicDisturbance | None:
    candidates: list[PeriodicDisturbance] = []
    for period in PERIODS:
        repeats = len(window) // period
        if repeats < PERIOD_MIN_REPEATS:
            continue

        # Medians, so that a few big one-off events in the window do not look periodic.
        # The strength is the peak itself, not peak minus the other phases: typing at a fixed
        # pace pushes some phases below zero and none above it.
        phase_medians = [statistics.median(window[phase::period]) for phase in range(period)]
        strength = max(phase_medians)

        # What the periodic pattern leaves unexplained, as the standard error of a phase median
        leftover = [abs(value - phase_medians[index % period]) for index, value in enumerate(window)]
        noise = 1.4826 * statistics.median(leftover)
        median_error = 1.2533 * noise / math.sqrt(repeats)

        is_periodic = strength >= PERIOD_MIN_STRENGTH and strength >= PERIOD_MIN_NOISE_RATIO * median_error
        if is_periodic:
            candidates.append(PeriodicDisturbance(
                period=period,
                phase=(start + phase_medians.index(strength)) % period,
                first_frame=start,
                last_frame=start + len(window),
                strength=strength,
                noise_ratio=strength / median_error if median_error > 0 else math.inf,
            ))

    if not candidates:
        return None

    strongest = max(candidate.strength for candidate in candidates)
    for candidate in candidates:
        if candidate.strength >= PERIOD_SHARE_OF_STRONGEST * strongest:
            return candidate

    return None


def print_report(video: Path, findings: Findings) -> None:
    print(f"{video}: {findings.frame_count} frames")

    blip_frames = sorted(findings.blips)
    print(f"{mark(blip_frames)} one-frame blips: {len(blip_frames)} frames")
    for frame in blip_frames[:BLIP_LINES_SHOWN]:
        for blip in findings.blips[frame]:
            height = blip.last_row - blip.first_row + 1
            shape = "thin line" if height <= THIN_MAX_ROWS else "tall: flash or missing picture"
            print(
                f"       frame {frame}: rows {blip.first_row}-{blip.last_row}, x {blip.left}-{blip.right},"
                f" strength {blip.strength} ({shape})"
            )
    if blip_frames:
        print(f"       all blip frames: {' '.join(str(frame) for frame in blip_frames)}")
        print(
            "       Every one-frame event at least 3 bands wide is reported, thin or tall."
            " An intended one-frame flash cannot be told apart and is reported too."
        )

    print(f"{mark(findings.repeats)} repeated frames inside a move: {len(findings.repeats)} frames")
    if findings.repeats:
        print(f"       frames: {' '.join(str(frame) for frame in findings.repeats)}")

    print(f"{mark(findings.periodic)} periodic one-frame disturbance: {len(findings.periodic)} found")
    for found in findings.periodic:
        print(
            f"       every {found.period} frames (frame % {found.period} == {found.phase}),"
            f" within frames {found.first_frame}-{found.last_frame},"
            f" strength {found.strength:.2f} = {found.noise_ratio:.0f}x noise"
            f" (flagged from {PERIOD_MIN_STRENGTH} and {PERIOD_MIN_NOISE_RATIO}x)"
        )


def mark(defects: list) -> str:
    return "[FAIL]" if defects else "[ ok ]"


if __name__ == "__main__":
    sys.exit(main())
