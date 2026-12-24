import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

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
