import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inflateSync } from "node:zlib";

const icons = join(__dirname, "../../icons");

function pngInfo(path: string): { width: number; height: number; alpha: boolean; interlaced: boolean } {
  const data = readFileSync(path);
  assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  let offset = 8;
  let info: { width: number; height: number; alpha: boolean; interlaced: boolean } | undefined;
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    if (type === "IHDR") {
      const colorType = data[offset + 17];
      info = {
        width: data.readUInt32BE(offset + 8),
        height: data.readUInt32BE(offset + 12),
        alpha: colorType === 4 || colorType === 6,
        interlaced: data[offset + 20] !== 0,
      };
    }
    offset += length + 12;
    if (type === "IEND") break;
  }
  assert.ok(info, "PNG contains an IHDR chunk");
  return info;
}

test("language tab icons are distinct 64px alpha PNGs without interlacing", () => {
  const lightPath = join(icons, "tlps-light-tab.png");
  const darkPath = join(icons, "tlps-dark-tab.png");
  const light = pngInfo(lightPath);
  const dark = pngInfo(darkPath);
  for (const image of [light, dark]) {
    assert.equal(image.width, 64);
    assert.equal(image.height, 64);
    assert.equal(image.alpha, true);
    assert.equal(image.interlaced, false);
  }
  assert.notDeepEqual(readFileSync(lightPath), readFileSync(darkPath));
});

// Decode RGBA PNG scanlines to check the artwork's footprint at Explorer size.
function rgbaPixels(path: string): Buffer {
  const data = readFileSync(path);
  assert.equal(data[24], 8, "8-bit PNG");
  assert.equal(data[25], 6, "RGBA PNG");
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < data.length;) {
    const length = data.readUInt32BE(offset);
    if (data.toString("ascii", offset + 4, offset + 8) === "IDAT") {
      chunks.push(data.subarray(offset + 8, offset + 8 + length));
    }
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
    return da <= db && da <= dc ? a : db <= dc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    assert.ok(filter <= 4);
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const a = x >= 4 ? pixels[i - 4] : 0;
      const b = y > 0 ? pixels[i - stride] : 0;
      const c = y > 0 && x >= 4 ? pixels[i - stride - 4] : 0;
      const predictor = [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][filter];
      pixels[i] = (raw[y * (stride + 1) + 1 + x] + predictor) & 255;
    }
  }
  return pixels;
}

test("tab artwork fills the icon and leaves the corners transparent", () => {
  for (const name of ["tlps-light-tab.png", "tlps-dark-tab.png"]) {
    const pixels = rgbaPixels(join(icons, name));
    const alpha = (x: number, y: number) => pixels[(y * 64 + x) * 4 + 3];
    for (const [x, y] of [[0, 0], [63, 0], [0, 63], [63, 63]]) {
      assert.equal(alpha(x, y), 0);
    }
    assert.ok(alpha(5, 20) > 128 && alpha(58, 20) > 128, "wide top layer");
    assert.ok(alpha(32, 56) > 128, "visible bottom layer");
  }
});
