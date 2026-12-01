// Generates the app icons in public/icons from one design. Run: node scripts/icons.mjs
// (uses sharp, which is already in node_modules as a wrangler dependency).
import { writeFileSync } from "node:fs";
import sharp from "sharp";

const dir = new URL("../public/icons/", import.meta.url);

// Four slightly uneven strokes and a slash, like a hand-drawn tally of five.
// `scale` shrinks the mark toward the centre (maskable icons need a safe zone);
// `rounded` gives the favicon its own rounded corners (iOS/Android mask the others).
function svg({ rounded, scale = 1.22 }) {
  const strokes = [
    [178, 158, 172, 352],
    [234, 150, 230, 358],
    [290, 156, 288, 352],
    [346, 150, 344, 358],
  ];
  const line = ([x1, y1, x2, y2]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  const slash = [132, 330, 386, 182];
  const t = `translate(256 256) scale(${scale}) translate(-256 -256)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#4b9bff"/><stop offset="1" stop-color="#1d4fc4"/>
</linearGradient>
<radialGradient id="glow" cx="0.3" cy="0.2" r="0.8">
<stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
</radialGradient>
</defs>
<rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#bg)"/>
<rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#glow)"/>
<g transform="${t}" stroke-linecap="round">
<g stroke="#0b2a78" stroke-opacity="0.28" stroke-width="34" transform="translate(0 10)">${strokes.map(line).join("")}</g>
<g stroke="#fff" stroke-width="34">${strokes.map(line).join("")}</g>
<g stroke="#0b2a78" stroke-opacity="0.22" stroke-width="34" transform="translate(0 8)">${line(slash)}</g>
<g stroke="#fff" stroke-width="34">${line(slash)}</g>
</g>
</svg>`;
}

const png = (opts, size, name) =>
  sharp(Buffer.from(svg(opts)), { density: (72 * size) / 512 * 2 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(new URL(name, dir).pathname.replace(/^\/(\w:)/, "$1"));

writeFileSync(new URL("favicon.svg", dir), svg({ rounded: true }) + "\n");
await Promise.all([
  png({ rounded: true }, 192, "icon-192.png"),
  png({ rounded: true }, 512, "icon-512.png"),
  png({ rounded: false }, 180, "apple-touch-icon.png"),
  png({ rounded: false, scale: 0.88 }, 512, "maskable-512.png"),
]);
console.log("Icons written to public/icons");
