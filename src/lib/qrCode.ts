// Pure TypeScript ISO/IEC 18004 QR Code matrix generator (Versions 1..6, ECC-L, Byte mode)
// Zero external dependencies; renders crisp SVG QR matrices for certificates & report cards.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], eccLen: number): number[] {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Array(data.length + eccLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }
  return res.slice(data.length);
}

interface QrVersionSpec {
  version: number;
  size: number;
  totalDataBytes: number;
  eccBytesPerBlock: number;
  blocks: number;
  alignCenters: number[];
}

// ECC Level L specifications for Versions 1..8
const QR_VERSIONS: QrVersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 19, eccBytesPerBlock: 7, blocks: 1, alignCenters: [] },
  { version: 2, size: 25, totalDataBytes: 34, eccBytesPerBlock: 10, blocks: 1, alignCenters: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, eccBytesPerBlock: 15, blocks: 1, alignCenters: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, eccBytesPerBlock: 20, blocks: 1, alignCenters: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, eccBytesPerBlock: 26, blocks: 1, alignCenters: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 136, eccBytesPerBlock: 18, blocks: 2, alignCenters: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 156, eccBytesPerBlock: 20, blocks: 2, alignCenters: [6, 22, 38] },
  { version: 8, size: 49, totalDataBytes: 194, eccBytesPerBlock: 24, blocks: 2, alignCenters: [6, 24, 42] },
];

function computeFormatBits(maskPattern: number): number {
  // ECC L = 01
  const data = (0b01 << 3) | (maskPattern & 0x7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec =
    QR_VERSIONS.find((v) => bytes.length + 2 <= v.totalDataBytes) ||
    QR_VERSIONS[QR_VERSIONS.length - 1];
  const capped = bytes.slice(0, spec.totalDataBytes - 2);

  // Build bitstream: Mode 0100 (4 bits) + Length (8 bits) + data + terminator + pad bytes
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(capped.length, 8);
  for (const b of capped) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < spec.totalDataBytes * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < spec.totalDataBytes * 8) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx++;
  }

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }

  // Split into blocks & compute Reed-Solomon ECC
  const blockLen = Math.floor(spec.totalDataBytes / spec.blocks);
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const start = b * blockLen;
    const chunk = dataBytes.slice(start, b === spec.blocks - 1 ? dataBytes.length : start + blockLen);
    dataBlocks.push(chunk);
    eccBlocks.push(rsEncode(chunk, spec.eccBytesPerBlock));
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }
  for (let i = 0; i < spec.eccBytesPerBlock; i++) {
    for (const blk of eccBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }

  const n = spec.size;
  const grid: (boolean | null)[][] = Array.from({ length: n }, () => new Array(n).fill(null));
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      grid[r][c] = val;
      reserved[r][c] = true;
    }
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isDark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFixed(r, c, isDark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of spec.alignCenters) {
    for (const c of spec.alignCenters) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFixed(r + dr, c + dc, isDark);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  setFixed(n - 8, 8, true);

  // Reserve version info for >= 7
  if (spec.version >= 7) {
    const vBits = spec.version === 7 ? 0x07c94 : 0x085bc;
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vBits >> i) & 1);
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      setFixed(a, b, bit);
      setFixed(b, a, bit);
    }
  }

  // Place data bits in zig-zag
  const allBits: number[] = [];
  for (const byte of interleaved) {
    for (let b = 7; b >= 0; b--) allBits.push((byte >> b) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const row = upward ? n - 1 - step : step;
      for (let dc = 0; dc <= 1; dc++) {
        const c = col - dc;
        if (!reserved[row][c]) {
          const bit = bitIdx < allBits.length ? allBits[bitIdx++] === 1 : false;
          // Mask pattern 0: (row + col) % 2 === 0
          const masked = (row + c) % 2 === 0 ? !bit : bit;
          grid[row][c] = masked;
        }
      }
    }
    upward = !upward;
  }

  // Write format bits for mask pattern 0
  const fmt = computeFormatBits(0);
  for (let i = 0; i <= 5; i++) setFixed(8, i, Boolean((fmt >> (14 - i)) & 1));
  setFixed(8, 7, Boolean((fmt >> 8) & 1));
  setFixed(8, 8, Boolean((fmt >> 7) & 1));
  setFixed(7, 8, Boolean((fmt >> 6) & 1));
  for (let i = 9; i <= 14; i++) setFixed(14 - i, 8, Boolean((fmt >> (14 - i)) & 1));

  for (let i = 0; i <= 7; i++) setFixed(n - 1 - i, 8, Boolean((fmt >> (14 - i)) & 1));
  for (let i = 8; i <= 14; i++) setFixed(8, n - 15 + i, Boolean((fmt >> (14 - i)) & 1));

  return grid.map((row) => row.map((cell) => Boolean(cell)));
}

export function buildQrSvgDataUri(text: string, sizePx = 112): string {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const quiet = 2;
  const total = n + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#0f172a"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function computeSubmissionVerificationCode(subId: string, studentId: string, totalScore: number): string {
  const seed = `${subId}|${studentId}|${totalScore.toFixed(2)}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `ZNV-${(h >>> 0).toString(36).toUpperCase().padStart(7, '0')}`;
}
