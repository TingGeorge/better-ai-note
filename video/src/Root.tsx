import { Composition } from "remotion";
import { Film, FILM_FRAMES } from "./Film";
import { FPS, HEIGHT, WIDTH } from "./timing";

export const RemotionRoot: React.FC = () => (
    <>
        <Composition id="Film" component={Film} durationInFrames={FILM_FRAMES} fps={FPS} width={WIDTH} height={HEIGHT} />
    </>
);
