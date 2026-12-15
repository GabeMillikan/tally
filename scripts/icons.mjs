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

// The picture shown with links to Tally (Open Graph): the icon and the tagline on the icon's blue.
function socialCard() {
  const icon = svg({ rounded: true }).replace("<svg ", '<svg x="84" y="165" width="300" height="300" ').replace(/id="(bg|glow)"/g, 'id="icon-$1"').replace(/url\(#(bg|glow)\)/g, "url(#icon-$1)");
  const font = "font-family=\"Segoe UI, Helvetica Neue, Arial, sans-serif\"";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs>
<linearGradient id="card" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#173f9e"/><stop offset="1" stop-color="#0b1f55"/></linearGradient>
<radialGradient id="shine" cx="0.25" cy="0.3" r="0.7"><stop offset="0" stop-color="#4b9bff" stop-opacity="0.45"/><stop offset="1" stop-color="#4b9bff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1200" height="630" fill="url(#card)"/>
<rect width="1200" height="630" fill="url(#shine)"/>
${icon}
<text x="440" y="275" ${font} font-size="104" font-weight="800" fill="#fff" letter-spacing="-3">Tally</text>
<text x="444" y="345" ${font} font-size="37" font-weight="600" fill="#fff">Keep count. Change at your own pace.</text>
<text x="444" y="408" ${font} font-size="30" fill="#b9cdf5">Limits, goals and trends for anything you track.</text>
<text x="444" y="450" ${font} font-size="30" fill="#b9cdf5">End-to-end encrypted. Works offline.</text>
</svg>`;
}

writeFileSync(new URL("favicon.svg", dir), svg({ rounded: true }) + "\n");
await sharp(Buffer.from(socialCard()))
  .png({ compressionLevel: 9 })
  .toFile(new URL("og.png", dir).pathname.replace(/^\/(\w:)/, "$1"));
await Promise.all([
  png({ rounded: true }, 192, "icon-192.png"),
  png({ rounded: true }, 512, "icon-512.png"),
  png({ rounded: false }, 180, "apple-touch-icon.png"),
  png({ rounded: false, scale: 0.88 }, 512, "maskable-512.png"),
]);
console.log("Icons written to public/icons");
