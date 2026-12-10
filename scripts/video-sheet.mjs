// Contact sheet of pictures: node scripts/video-sheet.mjs <out.png> <cols> <file>...
import sharp from 'sharp';
const [out, colsArg, ...files] = process.argv.slice(2);
const cols = Number(colsArg), W = 480, H = 270, LAB = 22;
const rows = Math.ceil(files.length / cols);
const parts = [];
for (let i = 0; i < files.length; i++) {
  const meta = await sharp(files[i]).metadata();
  const img = await sharp(files[i]).resize(W, H, { fit: 'contain', background: '#111' }).toBuffer();
  const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${LAB}"><rect width="100%" height="100%" fill="#000"/><text x="4" y="16" font-family="Arial" font-size="13" fill="#fff">${i + 1}. ${files[i].replace(/^docs\/shots\//, '').replace(/&/g, '&amp;')} (${meta.width}x${meta.height})</text></svg>`);
  const x = (i % cols) * W, y = Math.floor(i / cols) * (H + LAB);
  parts.push({ input: img, left: x, top: y }, { input: label, left: x, top: y + H });
}
await sharp({ create: { width: cols * W, height: rows * (H + LAB), channels: 3, background: '#222' } }).composite(parts).png().toFile(out);
console.log(out);
