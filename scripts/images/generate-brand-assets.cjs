// Source of truth: approved, outlined brand artwork. Do not edit public outputs.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '../..');
const publicDir = path.join(root, 'public');
const logo = fs.readFileSync(path.join(root, 'assets/brand/logo.svg'), 'utf8');
const badgePaths = [...logo.matchAll(/<path\b[^>]*\bid="badge-[^"]*"[^>]*\/?\s*>/g)]
  .map(([element]) => element);
const badge = badgePaths.join('');
if (!badge) throw new Error('Approved logo is missing badge paths');

function svg(size, inset, badgeSize) {
  const scale = badgeSize / 240;
  const x = inset + (badgeSize - 208 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#FFFFFF"/><g transform="translate(${x} ${inset}) scale(${scale})"><g transform="translate(-11 -10)">${badge}</g></g></svg>\n`;
}

function write(relative, contents) {
  const file = path.join(publicDir, relative);
  const data = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  if (fs.existsSync(file) && fs.readFileSync(file).equals(data)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`Brand asset: ${relative}`);
}

async function main() {
  write('images/logo.svg', logo);
  // The footer is green; pure white keeps all strokes legible on that background.
  write('images/logo_bottom.svg', logo.replace(/#151615|#659D28|#CDD3D5/gi, '#FFFFFF'));
  // Solid dark hexagon, white X/T and brand-green W preserve the full emblem at small sizes.
  // Derive it from the main logo so the favicon cannot drift into a different mark.
  const outline = badgePaths.find(element => element.includes('id="badge-outline"'));
  if (!outline) throw new Error('Approved logo is missing its badge outline');
  const outerPath = outline.match(/\bd="([^"]+)"/)[1].split('Z')[0] + 'Z';
  const inner = badgePaths.filter(element => element !== outline).join('').replace(/#151615/gi, '#FFFFFF');
  const favicon = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-13 2 256 256"><path fill="#151615" d="${outerPath}"/><g transform="translate(115 130) scale(1.25) translate(-115 -130)">${inner}</g></svg>\n`;
  const appIcon = svg(1024, 182, 660);
  write('favicon.svg', favicon);
  const raster = async (source, size) => sharp(Buffer.from(source), { density: 384 })
    .resize(size, size).png().toBuffer();
  const faviconImages = [];
  for (const size of [16, 32, 48]) {
    const data = await raster(favicon, size);
    faviconImages.push({ size, data });
    if (size !== 48) write(`favicon-${size}x${size}.png`, data);
  }
  // ICO directory + embedded PNG images, covering legacy favicon discovery.
  const header = Buffer.alloc(6 + 16 * faviconImages.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(faviconImages.length, 4);
  let offset = header.length;
  faviconImages.forEach(({ size, data }, index) => {
    const entry = 6 + index * 16;
    header[entry] = size;
    header[entry + 1] = size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  write('favicon.ico', Buffer.concat([header, ...faviconImages.map(({ data }) => data)]));
  for (const [file, size] of [
    ['apple-touch-icon.png', 180],
    ['android-chrome-192x192.png', 192],
    ['android-chrome-512x512.png', 512],
  ]) write(file, await raster(appIcon, size));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
