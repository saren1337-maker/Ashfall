/* Helpers on other cores. The page starts them before anything else: while the main one waits for
   the scripts and the graphics chip, one shapes the land and two paint the textures. The game
   does it all itself if they fail, only later. */
import { shapeGround } from './ground.js';
import { PAINT } from './paint.js';

const buffers = (list) => list.map((a) => a.buffer); // handed over, not copied

onmessage = ({ data: { job, low } }) => {
  if (job === 'land') {
    const land = shapeGround(low);
    const { height, pos, nor, uv, colors } = land;
    postMessage(land, buffers([height, pos, nor, uv, colors]));
    return;
  }
  const images = {};
  for (const name in PAINT) {
    if ((name === 'grass') !== (job === 'grass')) continue; // grass takes as long as all the others
    const [size, draw] = PAINT[name];
    const g = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
    draw(g, size);
    images[name] = g.getImageData(0, 0, size, size);
  }
  postMessage(images, buffers(Object.values(images).map((i) => i.data)));
};
