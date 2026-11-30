import { Composition } from "remotion";
import { Film, FILM_FRAMES } from "./Film";
import { Sample } from "./Sample";
import { atBar, FPS, HEIGHT, WIDTH } from "./timing";

export const RemotionRoot: React.FC = () => (
    <>
        <Composition id="Film" component={Film} durationInFrames={FILM_FRAMES} fps={FPS} width={WIDTH} height={HEIGHT} />
        <Composition id="Sample" component={Sample} durationInFrames={atBar(8)} fps={FPS} width={WIDTH} height={HEIGHT} />
    </>
);
