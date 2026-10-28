// Renders the FIKA app icons (the route "F" ending at a stop, white on black) to PNG with sharp.
// The glyph is the one in components/brand.tsx. Run: npm run icons
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROUTE = "M6.5 19.5V8A2.5 2.5 0 0 1 9 5.5h4.5M6.5 12.5h5";
const STOP = { cx: 16.25, cy: 5.5, r: 2.75 };

function svg(size, { radius, inset }) {
  const scale = (size * (1 - inset * 2)) / 24;
  const offset = size * inset;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="#000"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">
    <path d="${ROUTE}" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${STOP.cx}" cy="${STOP.cy}" r="${STOP.r}" fill="#fff"/>
  </g>
</svg>
`;
}

const out = path.resolve("public/icons");
fs.mkdirSync(out, { recursive: true });

const targets = [
  { file: "icon-192.png", size: 192, radius: 40, inset: 0.2 },
  { file: "icon-512.png", size: 512, radius: 108, inset: 0.2 },
  // Maskable icons need the mark inside the central safe zone and a full-bleed background.
  { file: "icon-maskable-512.png", size: 512, radius: 0, inset: 0.28 },
  { file: "apple-touch-icon.png", size: 180, radius: 0, inset: 0.22 },
];

for (const t of targets) {
  await sharp(Buffer.from(svg(t.size, t)))
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(out, t.file));
  console.log("wrote", t.file);
}
fs.writeFileSync(path.resolve("app/icon.svg"), svg(64, { radius: 14, inset: 0.16 }));
console.log("wrote app/icon.svg");
