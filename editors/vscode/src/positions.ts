export interface IndexRange {
  start: number;
  end: number;
}

export function byteOffsetToIndex(text: string, byteOffset: number): number {
  const target = Math.max(0, Math.trunc(byteOffset));
  let bytes = 0;
  let index = 0;
  while (index < text.length && bytes < target) {
    const first = text.charCodeAt(index);
    let width = 1;
    let byteWidth: number;
    if (first >= 0xd800 && first <= 0xdbff &&
        index + 1 < text.length &&
        text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
      const second = text.charCodeAt(index + 1);
      const codePoint = 0x10000 + ((first - 0xd800) << 10) + second - 0xdc00;
      width = 2;
      byteWidth = codePoint <= 0x7ff ? 2 : 4;
    } else if (first >= 0xd800 && first <= 0xdfff) {
      byteWidth = 3;
    } else if (first <= 0x7f) {
      byteWidth = 1;
    } else if (first <= 0x7ff) {
      byteWidth = 2;
    } else {
      byteWidth = 3;
    }
    if (bytes + byteWidth > target) break;
    bytes += byteWidth;
    index += width;
  }
  return index;
}

export function byteSpanToIndexRange(text: string, start: number, end: number): IndexRange {
  const startIndex = byteOffsetToIndex(text, start);
  return { start: startIndex, end: Math.max(startIndex, byteOffsetToIndex(text, end)) };
}
