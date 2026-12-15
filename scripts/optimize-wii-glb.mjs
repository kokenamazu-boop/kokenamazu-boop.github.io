// mimitchi-wii.glb を軽くする一度きりのスクリプト。
// 形（頂点の位置・法線・UV・三角形）は変えず、同じ値の頂点を1つにまとめて
// 添字（uint16）で参照する。Draco / Meshopt / KTX2 は使わない。
// テクスチャは 256px の PNG（5084 bytes）のまま。必要なら次のように実行する。
//
//   node scripts/optimize-wii-glb.mjs [元のglb] [出力先]
import fs from 'node:fs';

const src = process.argv[2] || 'design/d-elements/models/mimitchi-wii.glb';
const out = process.argv[3] || 'public/models/mimitchi-wii.glb';

const glb = fs.readFileSync(src);
if (glb.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a glb');
const jsonLength = glb.readUInt32LE(12);
const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength));
const binStart = 20 + jsonLength + 8;

const componentSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const componentCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(index) {
  const a = json.accessors[index];
  const bv = json.bufferViews[a.bufferView];
  const n = componentCount[a.type];
  const size = componentSize[a.componentType];
  const start = binStart + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const rows = [];
  for (let k = 0; k < a.count; k++) {
    const row = [];
    for (let c = 0; c < n; c++) {
      const off = start + (k * n + c) * size;
      if (a.componentType === 5126) row.push(glb.readFloatLE(off));
      else if (a.componentType === 5125) row.push(glb.readUInt32LE(off));
      else if (a.componentType === 5123) row.push(glb.readUInt16LE(off));
      else if (a.componentType === 5121) row.push(glb.readUInt8(off));
      else if (a.componentType === 5122) row.push(glb.readInt16LE(off));
      else if (a.componentType === 5120) row.push(glb.readInt8(off));
      else throw new Error('unsupported componentType ' + a.componentType);
    }
    rows.push(row);
  }
  return rows;
}

function rawAccessorBytes(index) {
  const a = json.accessors[index];
  const bv = json.bufferViews[a.bufferView];
  const size = componentSize[a.componentType] * componentCount[a.type];
  const start = binStart + (bv.byteOffset || 0) + (a.byteOffset || 0);
  return { start, size, count: a.count };
}

const posInfo = rawAccessorBytes(1);
const uvInfo = rawAccessorBytes(2);
const norInfo = rawAccessorBytes(3);
const indices = readAccessor(0).map((r) => r[0]);
for (const info of [posInfo, uvInfo, norInfo]) {
  if (info.count !== indices.length) throw new Error('expected one vertex per index');
}

// 同じ位置・法線・UV の頂点をまとめる（値は元のバイト列のまま）。
const unique = new Map();
const remap = new Uint16Array(indices.length);
for (let i = 0; i < indices.length; i++) {
  const vi = indices[i];
  const key =
    glb.subarray(posInfo.start + vi * posInfo.size, posInfo.start + (vi + 1) * posInfo.size).toString('hex') +
    '|' +
    glb.subarray(norInfo.start + vi * norInfo.size, norInfo.start + (vi + 1) * norInfo.size).toString('hex') +
    '|' +
    glb.subarray(uvInfo.start + vi * uvInfo.size, uvInfo.start + (vi + 1) * uvInfo.size).toString('hex');
  let ni = unique.get(key);
  if (ni === undefined) {
    ni = unique.size;
    unique.set(key, ni);
  }
  remap[i] = ni;
}
const vertexCount = unique.size;
if (vertexCount > 65535) throw new Error('too many unique vertices for uint16 indices');

// 元の頂点順で、まとめた頂点のバイト列を作る。
const firstOldVertex = new Int32Array(vertexCount).fill(-1);
for (let i = 0; i < indices.length; i++) {
  const ni = remap[i];
  if (firstOldVertex[ni] < 0) firstOldVertex[ni] = indices[i];
}
function packed(info) {
  const buf = Buffer.alloc(vertexCount * info.size);
  for (let ni = 0; ni < vertexCount; ni++) {
    const old = firstOldVertex[ni];
    glb.copy(buf, ni * info.size, info.start + old * info.size, info.start + (old + 1) * info.size);
  }
  return buf;
}
const positionBuf = packed(posInfo);
const normalBuf = packed(norInfo);
const uvBuf = packed(uvInfo);
const indexBuf = Buffer.alloc(indices.length * 2);
for (let i = 0; i < indices.length; i++) indexBuf.writeUInt16LE(remap[i], i * 2);

const imageView = json.bufferViews[json.images[0].bufferView];
const imageBuf = Buffer.from(
  glb.subarray(
    binStart + (imageView.byteOffset || 0),
    binStart + (imageView.byteOffset || 0) + imageView.byteLength,
  ),
);

const binParts = [];
let binLength = 0;
function addView(buf) {
  if (binLength % 4) {
    const pad = Buffer.alloc(4 - (binLength % 4));
    binParts.push(pad);
    binLength += pad.length;
  }
  const view = { buffer: 0, byteOffset: binLength, byteLength: buf.length };
  binParts.push(buf);
  binLength += buf.length;
  return view;
}
const views = [
  addView(indexBuf),
  addView(positionBuf),
  addView(uvBuf),
  addView(normalBuf),
  addView(imageBuf),
];
while (binLength % 4) {
  binParts.push(Buffer.alloc(1));
  binLength++;
}
const bin = Buffer.concat(binParts);

const next = {
  ...json,
  accessors: json.accessors.map((a, i) => {
    if (i === 0) {
      return { ...a, bufferView: 0, byteOffset: 0, componentType: 5123, count: indices.length, min: [0], max: [vertexCount - 1] };
    }
    if (i === 1) return { ...a, bufferView: 1, byteOffset: 0, count: vertexCount };
    if (i === 2) return { ...a, bufferView: 2, byteOffset: 0, count: vertexCount };
    if (i === 3) return { ...a, bufferView: 3, byteOffset: 0, count: vertexCount };
    return a;
  }),
  bufferViews: views,
  buffers: [{ byteLength: bin.length }],
  images: json.images.map((img) => ({ ...img, bufferView: 4 })),
};

const jsonBuf = Buffer.from(JSON.stringify(next));
const jsonPad = Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20);
const jsonChunk = Buffer.concat([jsonBuf, jsonPad]);
const total = 12 + 8 + jsonChunk.length + 8 + bin.length;
const header = Buffer.alloc(12);
header.write('glTF', 0, 'ascii');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonChunk.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(bin.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

fs.writeFileSync(out, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, bin]));
console.log(
  'vertices',
  indices.length,
  '->',
  vertexCount,
  'bytes',
  glb.length,
  '->',
  total,
  `(${(total / 1024).toFixed(1)}KB)`,
  'texture',
  `${imageBuf.length} bytes`,
);
