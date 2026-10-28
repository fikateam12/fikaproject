// Renders the FIKA app icons from the brand mark in public/icons/dark-logo.svg (the light mark), on
// the dark rounded tile of public/icons/logo.png, at every size the browsers and phones ask for.
// Drawn from the vector so they stay sharp. Run: npm run icons
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const TILE = "#181818";
// The mark's own size (its viewBox) and its share of the tile's width, as in logo.png.
const MARK_W = 349;
const MARK_H = 247;
const source = fs.readFileSync(path.resolve("public/icons/dark-logo.svg"), "utf8");
const inner = source
  .replace(/<\?xml[^>]*>/, "")
  .replace(/<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "");

function svg(size, { radius, mark }) {
  const w = size * mark;
  const h = (w * MARK_H) / MARK_W;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius * size}" fill="${TILE}"/>
  <svg x="${(size - w) / 2}" y="${(size - h) / 2}" width="${w}" height="${h}" viewBox="0 0 ${MARK_W} ${MARK_H}">${inner}</svg>
</svg>
`;
}

const out = path.resolve("public/icons");
const targets = [
  { file: "icon-192.png", size: 192, radius: 0.17, mark: 0.47 },
  { file: "icon-512.png", size: 512, radius: 0.17, mark: 0.47 },
  // Maskable icons are cropped to a circle or squircle: full-bleed tile, mark inside the safe zone.
  { file: "icon-maskable-512.png", size: 512, radius: 0, mark: 0.42 },
  // iOS rounds the corners itself.
  { file: "apple-touch-icon.png", size: 180, radius: 0, mark: 0.47 },
];

for (const t of targets) {
  await sharp(Buffer.from(svg(t.size, t)))
    .png({ compressionLevel: 9 })
    .toFile(path.join(out, t.file));
  console.log("wrote", t.file);
}
fs.writeFileSync(path.resolve("app/icon.svg"), svg(64, { radius: 0.17, mark: 0.62 }));
console.log("wrote app/icon.svg");
