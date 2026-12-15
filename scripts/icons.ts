// Genera los iconos PNG de la app a partir de public/icon.svg y public/icon-maskable.svg,
// y la imagen de la vista previa al compartir (public/og.svg → og.png, 1200x630)
//   npm run icons

import sharp from 'sharp';
import { join } from 'node:path';

const pub = join(import.meta.dirname, '..', 'public');
const jobs: [string, string, number][] = [
  ['icon.svg', 'icon-192.png', 192],
  ['icon.svg', 'icon-512.png', 512],
  ['icon-maskable.svg', 'icon-maskable-512.png', 512],
  ['icon-maskable.svg', 'apple-touch-icon.png', 180],
];
for (const [src, out, size] of jobs) {
  await sharp(join(pub, src)).resize(size, size).png().toFile(join(pub, out));
  console.log(out);
}

await sharp(join(pub, 'og.svg')).png({ compressionLevel: 9, palette: true }).toFile(join(pub, 'og.png'));
console.log('og.png');
