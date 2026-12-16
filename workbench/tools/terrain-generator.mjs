import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { buildComposedTerrain, climates, composedKinds, resolveTerrainLayout, rocks, sandyLakeMargin } from './terrain-composition.mjs';
import {terrainStrokes,sculptTerrain,paintTerrain} from './terrain-brushes.mjs';

const classicGenerators = { estuary: buildEstuary, alpine: buildAlpine, badlands: buildBadlands };
export const terrainKinds = Object.freeze([...Object.keys(classicGenerators), ...composedKinds]);
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const blend = (a, b, t) => a + (b - a) * t;
const smooth = value => {
 const t = clamp(value);
 return t * t * (3 - 2 * t);
};
const square = value => value * value;

function random(x, z, seed) {
 let n = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 1274126177);
 n = Math.imul(n ^ (n >>> 13), 3266489917);
 return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z, scale, seed) {
 const ix = Math.floor(x / scale), iz = Math.floor(z / scale);
 const u = smooth(x / scale - ix), v = smooth(z / scale - iz);
 return blend(
  blend(random(ix, iz, seed), random(ix + 1, iz, seed), u),
  blend(random(ix, iz + 1, seed), random(ix + 1, iz + 1, seed), u), v
 ) - 0.5;
}

export const terrainMaterials = [
 'sand', 'gravel', 'mud', 'grass_block', 'stone', 'andesite', 'tuff',
 'terracotta', 'red_sandstone', 'sandstone', 'snow_block', 'coarse_dirt', 'podzol',
 'calcite', 'basalt', 'blackstone'
];
const [sand, gravel, mud, grass, stone, andesite, tuff, clay, redRock, sandRock, snow, soil, podzol, calcite, basalt, blackstone] =
 terrainMaterials.map((_, index) => index);
const limestoneCode = rocks.indexOf('limestone'), volcanicCode = rocks.indexOf('volcanic'), sedimentCode = rocks.indexOf('sedimentary');
const aridCode = climates.indexOf('arid'), borealCode = climates.indexOf('boreal'), tropicalCode = climates.indexOf('tropical');
const rockSurface = new Set([stone, andesite, tuff, clay, redRock, sandRock, calcite, basalt, blackstone]);

function dimensions(input) {
 const { seed = randomBytes(4).readUInt32LE(), width = 256, depth = 192, waterY = 63, layout,
  kind = layout === undefined ? 'auto' : 'custom' } = input;
 if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('Seed must be an unsigned 32-bit integer');
 if (![width, depth].every(n => Number.isInteger(n) && n >= 96 && n <= 1024)) {
  throw Error('Terrain dimensions must be integers from 96 to 1024');
 }
 if (!Number.isInteger(waterY) || waterY < 16 || waterY > 147) throw Error('Water Y must be 16..147');
 const candidates = layout === undefined ? terrainKinds : composedKinds;
 const selected = kind === 'auto' ? candidates[Math.floor(random(9, 17, seed) * candidates.length)] : kind;
 if (selected !== 'custom' && !terrainKinds.includes(selected)) throw Error('Unknown terrain kind: ' + kind);
 if (layout !== undefined && Object.hasOwn(classicGenerators, selected)) throw Error('Custom layout needs a composable terrain kind');
 return { seed, width, depth, waterY, kind: selected };
}

function buildEstuary({ seed, width, depth, waterY, elevation, connectedTarget }, step) {
 const phase = random(3, 11, seed) * 1.6;
 const islandPhase = random(7, 68, seed) * 0.13;
 const sandTail = 0.66 + random(3, 79, seed) * 0.16;
 const northSplit = random(14, 6, seed) > 0.28;
 // A drowned valley. Tidal branches leave its axis and reunite near the inlet.
 for (let x = 0; x < width; x++) {
  const u = x / (width - 1);
  const center = depth * (0.50 + 0.081 * Math.sin(u * 7.4 + phase)
                              - 0.047 * Math.sin(u * 15 + phase));
  const valleyHalf = depth * blend(0.12, 0.37, smooth((u - 0.18) / 0.77));
  const floodWidth = depth * (0.034 + 0.047 * smooth(u / 0.85));
  const branchLife = smooth((u - 0.22 - islandPhase) / 0.19) * (1 - smooth((u - sandTail) / 0.19));
  const secondLife = northSplit ? smooth((u - 0.38) / 0.14) * (1 - smooth((u - 0.82 + islandPhase) / 0.21)) : 0;
  const branch = center + depth * (0.15 + 0.043 * Math.sin(10 * u + phase)) * branchLife;
  const second = center - depth * (0.13 + 0.038 * Math.sin(20 * u + 2 * phase)) * secondLife;
  const mouth = smooth((u - 0.70) / 0.27);
  const bend = Math.sin(u * 7.4 + phase) - 2 * Math.sin(u * 15 + phase);
  const floor = -8.5 - mouth * 8;
  for (let z = 0; z < depth; z++) {
   const i = z * width + x;
   const r = Math.abs(z - center);
   const rough = noise(x, z, 25 * step, seed + 14);
   const detail = noise(x, z, 7 * step, seed + 37);
   const shore = (r - valleyHalf + rough * 26 * step + detail * 5 * step) / (depth * 0.29);
   const upland = 5 + 23 * smooth(shore) - 8 * mouth;
   const flat = 0.7 + 4.3 * rough + 1.15 * detail - 9.4 * mouth;
   let relative = blend(flat, upland + 9 * rough + 2.4 * detail,
                        smooth((r - valleyHalf + depth * 0.045) / (depth * 0.14))) - 4.2 * mouth;

   // Opposing tidal branches frame elongated islands. Their ends fade into flats.
   if (u > 0.25 && u < 0.95) {
    const shelf = smooth((u - 0.26 - islandPhase) / 0.18) * (1 - smooth((u - sandTail) / 0.21));
    const bar = Math.abs(z - blend(center, branch, 0.58 + detail * 0.24) + rough * 12 * step);
    const backBar = Math.abs(z - blend(center, second, 0.72) - rough * 14 * step);
    const exposed = smooth((u - 0.54) / 0.12) * (1 - smooth((u - 0.87) / 0.07));
    relative += (5.6 + 12 * Math.max(0, rough)) * shelf *
     (1 - smooth(bar / (depth * (0.042 + 0.025 * rough) + 4.4 * detail)));
    if (northSplit) relative += (4 + 8 * Math.max(0, rough)) * exposed *
      (1 - smooth(backBar / (depth * 0.037 + 2.7 * detail)));
   }
   const off = z - center;
   const inside = off * bend > 0;
   const channelWidth = floodWidth * (inside ? 1.28 : 0.84);
   const main = blend(floor, Math.max(1.6, relative), smooth(r / channelWidth));
   relative = Math.min(relative, main);
   if (r < 1.15) connectedTarget[i] = 1;
   if (branchLife > 0.04) {
    const lateral = Math.abs(z - branch);
    relative = Math.min(relative, blend(-2.8 - 4.2 * branchLife, Math.max(0.75, relative),
                                      smooth(lateral / (floodWidth * (0.32 + 0.31 * branchLife)))));
   }
   if (secondLife > 0.04) {
    const lateral = Math.abs(z - second);
    relative = Math.min(relative, blend(-2.4 - 3.6 * secondLife, Math.max(0.5, relative),
                                      smooth(lateral / (floodWidth * (0.27 + 0.30 * secondLife)))));
   }
   elevation[i] = waterY + relative;
  }
 }
}

function buildAlpine({ seed, width, depth, waterY, elevation, connectedTarget }, step) {
 const phase = random(4, 25, seed) * 2.4;
 const verticalScale = clamp(Math.sqrt(Math.min(width, depth) / 448), 0.35, 1.29);
 for (let z = 0; z < depth; z++) {
  const v = z / (depth - 1);
  const lakeT = Math.sin(v * Math.PI);
  const center = width * (0.36 + 0.044 * Math.sin(v * 7.3 + phase));
  const lakeWidth = width * (0.037 + 0.086 * lakeT ** 1.8 + 0.031 * lakeT * Math.sin(v * 11 + phase));
  const crest = width * (0.80 + 0.044 * Math.cos(v * 12 + phase));
  const peak = 66 + 46 * smooth(Math.sin(v * 16 + phase) * 0.5 + 0.5);
  const ascent = Math.max(crest - center - lakeWidth, 1);
  const cliffShape = Math.max(0, Math.sin(v * 28 + phase + 1.2)) ** 8;
  for (let x = 0; x < width; x++) {
   const i = z * width + x;
   const rough = noise(x, z, 33 * step, seed + 17);
   const details = noise(x, z, 10 * step, seed + 67);
   const distance = Math.abs(x - center);
   const bankWidth = Math.max(Math.max(3.25, width * 0.014), lakeWidth + rough * 14 * step + details * 4 * step);
   const shore = distance - bankWidth;
   const t = (x - center - lakeWidth) / ascent;
   const height = t < 1 ? peak * (0.24 * smooth(t / 0.72) + 0.76 * smooth((t - 0.30) / 0.70))
    : peak * (1 - smooth((t - 1) / 0.65));
   const spur = 16 * smooth(t) * noise(x + 1.1 * z, z, 21 * step, seed + 127);
   const cliff = 16 * cliffShape * (smooth((t - 0.53) / 0.075) - smooth((t - 0.68) / 0.3));
   const west = x < center ? 21 * smooth((center - x - lakeWidth) / (width * 0.21)) : 0;
   const foothills = 1 - smooth(t / 0.52);
   const relief = 5 + (height + spur + cliff + west) * verticalScale + (7 - 3 * foothills) * rough + 3 * details;
   elevation[i] = waterY + (shore < 0 ? -2 - 13 * smooth(-shore / (width * 0.08))
    : smooth(shore / (12 * step)) * Math.max(1, relief));
   if (distance < 1.15) connectedTarget[i] = 1;
  }
 }
}

function buildBadlands({ seed, width, depth, waterY, elevation, connectedTarget }, step) {
 const pad = [
  [0.28, 0.30, 0.22, 0.25, 63], [0.66, 0.33, 0.25, 0.21, 52],
  [0.52, 0.73, 0.29, 0.16, 43], [0.88, 0.64, 0.17, 0.19, 29]
 ].map(([x, z, rx, rz, rise], i) => {
  const rotation = (random(i, 57, seed) - 0.5) * 1.4;
  return {
   x: (x + (random(i, 31, seed) - 0.5) * 0.075) * width,
   z: (z + (random(i, 39, seed) - 0.5) * 0.09) * depth,
   rx: rx * width, rz: rz * depth, rise,
   cosine: Math.cos(rotation), sine: Math.sin(rotation)
  };
 });
 const main = pad[0];
 const riverPhase = random(9, 6, seed);
 for (let z = 0; z < depth; z++) {
  const v = z / (depth - 1);
  const riverX = width * (0.48 + 0.064 * Math.sin(v * 6.8 + riverPhase));
  const cutWidth = width * (0.042 + 0.016 * Math.sin(v * Math.PI));
  for (let x = 0; x < width; x++) {
   const i = z * width + x;
   const rough = noise(x, z, 26 * step, seed + 56), detail = noise(x, z, 8 * step, seed + 58);
   const warp = noise(x, z, 42 * step, seed + 60);
   let rock = 0;
   for (const mesa of pad) {
    const lx = x - mesa.x + rough * 31 * step, lz = z - mesa.z + warp * 35 * step;
    const a = (lx * mesa.cosine + lz * mesa.sine) / mesa.rx;
    const b = (lz * mesa.cosine - lx * mesa.sine) / mesa.rz;
    const r = Math.sqrt(a * a + b * b) + 0.52 * Math.abs(a * b);
    if (r >= 1.02) continue;
    const t = 1 - smooth((r - 0.20) / 0.82);
    // Hard beds retain shoulders. A weak continuous term prevents flat rings.
    const level = t * mesa.rise;
    const layer = Math.floor((level + 5.8 * warp) / 9);
    const strata = layer * 9 + 9 * smooth((level + 5.8 * warp - layer * 9) / 9) - 5.8 * warp;
    rock = Math.max(rock, blend(level, strata, 0.42) + t * (7 * rough + 4 * detail));
   }
   const floor = 8 + rock + 7 * rough + 2 * detail;
   const diff = Math.abs(x - riverX);
   elevation[i] = waterY + Math.min(floor,
    blend(-4.5, Math.max(2, floor), smooth((diff - 1.25) / cutWidth)));
   if (diff < 1.15) connectedTarget[i] = 1;
  }
 }
 return { x: main.x, z: main.z, rx: Math.max(3, main.rx * 0.24), rz: main.rz * 1.5,
          floor: waterY + 7, height: 11 + Math.floor(random(2, 8, seed) * 5) };
}

// One queue shared by every cell. All water levels use the same ocean/outlet seeds.
function flood(ground, { width, depth, kind, waterSeeds }, waterY) {
 if (waterSeeds?.length === 0) return new Uint8Array(ground.length);
 const seen = new Uint8Array(ground.length), queue = new Int32Array(ground.length);
 let end = 0;
 function visit(i) {
  if (!seen[i] && ground[i] < waterY) {
   seen[i] = 1;
   queue[end++] = i;
  }
 }
 if (waterSeeds) {
  for (const index of waterSeeds) visit(index);
 } else if (kind === 'estuary') {
  for (let z = 0; z < depth; z++) visit(z * width + width - 1);
 } else {
  for (let x = 0; x < width; x++) {
   visit(x);
   visit((depth - 1) * width + x);
  }
 }
 for (let start = 0; start < end; start++) {
  const i = queue[start], x = i % width;
  if (x > 0) visit(i - 1);
  if (x + 1 < width) visit(i + 1);
  if (i >= width) visit(i - width);
  if (i + width < ground.length) visit(i + width);
 }
 return seen;
}

function composedMaterial(field, i, y, slope, patch, snowLine) {
 const climate = field.biome[i], rock = field.geology[i], aboveWater = y - field.waterY;
 const oasis = field.lakeMargin?.[i] === sandyLakeMargin;
 if (oasis && field.wet[i]) return mud;
 const wetSoilHeight = 0.36 + 1.3 * Math.max(0, patch);
 if (oasis && field.highWet[i] && field.elevation[i] - field.waterY <= wetSoilHeight) return grass;
 if (field.wet[i] || field.highWet[i]) {
  if (slope > 0.54) return gravel;
  if (rock === volcanicCode && aboveWater < -2) return blackstone;
  return climate === tropicalCode || climate === aridCode || aboveWater >= -2 && patch > 0.02 ? sand : mud;
 }
 if (oasis && slope < 0.67 && aboveWater <= 6) return patch < -0.08 ? sand : patch > 0.13 ? soil : grass;
 if (climate === borealCode && y > snowLine + 13 * patch && slope < 1.02) return snow;
 if (field.dunes[i]) return sand;
 if (slope > 0.66 || rock === volcanicCode && aboveWater > 13) {
  if (rock === limestoneCode) return patch > -0.14 ? calcite : stone;
  if (rock === volcanicCode) return patch > 0.06 ? basalt : blackstone;
  if (rock === sedimentCode) return patch > -0.06 ? sandRock : clay;
  return patch > 0.04 ? andesite : stone;
 }
 if (climate === aridCode) return rock === sedimentCode && slope > 0.45 && patch > 0.1 ? sandRock : sand;
 if (climate === tropicalCode && aboveWater <= 3 && field.layout.water.ocean.length > 0) return sand;
 if (climate === borealCode && patch > 0.06) return podzol;
 return patch > 0.17 ? soil : grass;
}

function valleyMaterial(field,i,x,z,slope,patch,snowLine){
 const {ground,elevation,waterY,seed,width,depth}=field;
 const y=ground[i],aboveWater=y-waterY,bank=field.riverBanks?.[i]??0;
 const rock=field.geology[i],climate=field.biome[i];
 if(field.lakeMargin?.[i]===sandyLakeMargin||field.dunes[i]||climate===aridCode)
  return composedMaterial(field,i,y,slope,patch,snowLine);
 if(field.wet[i]||field.highWet[i]){
  if(bank&&climate!==tropicalCode)return slope>.66?gravel:patch>.12?sand:mud;
  return composedMaterial(field,i,y,slope,patch,snowLine);
 }
 if(climate===borealCode&&y>snowLine+13*patch&&slope<1.02)return snow;
 const left=Math.max(0,x-4),right=Math.min(width-1,x+4);
 const north=Math.max(0,z-4),south=Math.min(depth-1,z+4);
 const broadSlope=Math.hypot((elevation[z*width+right]-elevation[z*width+left])/(right-left),
  (elevation[south*width+x]-elevation[north*width+x])/(south-north));
 const seams=noise(x,z,26,seed+468),edge=noise(x,z,6,seed+471);
 const exposed=0.67*broadSlope+0.33*slope+0.46*seams+0.20*edge+clamp(aboveWater/100)*0.12;
 if(rock===volcanicCode&&aboveWater>13)return patch>0.06?basalt:blackstone;
 if(exposed>0.79||slope>1.17){
  if(rock===limestoneCode)return seams>0.20&&edge>-.13?calcite:stone;
  if(rock===sedimentCode)return seams>0.17&&edge>-.19?sandRock:andesite;
  return seams+edge*.2>0.08?andesite:stone;
 }
 if(exposed>0.59)return bank>.3&&patch>.06?gravel:seams+edge*.3>0.04?gravel:soil;
 if(bank>.5&&aboveWater<=3&&patch>.06)return gravel;
 if(climate===tropicalCode&&aboveWater<=3&&field.layout.water.ocean.length&&patch>-.08)return sand;
 if(climate===borealCode&&patch>.06)return podzol;
 return patch+edge*.2>0.17?soil:grass;
}

function consolidateSlopeCover(field,surface,slopes,counts){
 const {width,depth,ground,waterY}=field;
 const original=surface.slice();
 const turf=i=>original[i]===grass||original[i]===podzol;
 for(let z=1;z<depth-1;z++)for(let x=1;x<width-1;x++){
  const i=z*width+x;
  if(ground[i]<=waterY+5||slopes[i]<.43||!turf(i))continue;
  // Soil and grass occupy shelves wide enough for a continuous patch.
  const patch=[-width,width].some(row=>[-1,1].some(side=>
   turf(i+row)&&turf(i+side)&&turf(i+row+side)));
  if(patch)continue;
  const adjacentRock=[i-width,i+width,i-1,i+1].map(j=>original[j]).filter(material=>rockSurface.has(material));
  surface[i]=adjacentRock.length>=3?adjacentRock.find(m=>adjacentRock.filter(n=>n===m).length>=2)??adjacentRock[0]:
   adjacentRock.length?gravel:soil;
  if(rockSurface.has(surface[i]))counts.rock++;
 }
}

// One buffered transfer pass. Preserve low cells, ridge faces and the protected thalweg.
function settleSlopes(field) {
 const { elevation, width, depth, waterY, connectedTarget } = field;
 const delta = new Float32Array(elevation.length);
 const offsets = [-1, 1, -width, width];
 for (let z = 1; z < depth - 1; z++) for (let x = 1; x < width - 1; x++) {
  const i = z * width + x, h = elevation[i];
  if (h <= waterY + 2 || connectedTarget[i]) continue;
  let low = i;
  for (const offset of offsets) {
   const j = i + offset;
   if (!connectedTarget[j] && elevation[j] > waterY + 1 && elevation[j] < elevation[low]) low = j;
  }
  const drop = h - elevation[low];
  if (drop <= 1.8 || drop >= 4.5) continue;
  const move = (drop - 1.8) * 0.13;
  delta[i] -= move;
  delta[low] += move;
 }
 for (let i = 0; i < elevation.length; i++) elevation[i] += delta[i];
}

function classify(field, step) {
 const { width, depth, seed, waterY, kind, ground, elevation, wet, highWet, lowWet } = field;
 const surface = new Uint8Array(ground.length), slopes = new Float32Array(ground.length);
 const counts = { wet: 0, tidal: 0, shallow: 0, land: 0, snow: 0, rock: 0, lo: Infinity, hi: -Infinity };
 const alpineSnow = 46 * clamp(Math.sqrt(Math.min(width, depth) / 384), 0.50, 1.12);
 for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
  const i = z * width + x, y = ground[i];
  const dx = elevation[i + (x + 1 < width ? 1 : 0)] - elevation[i - (x ? 1 : 0)];
  const dz = elevation[i + (z + 1 < depth ? width : 0)] - elevation[i - (z ? width : 0)];
  const slope = Math.hypot(dx, dz) * 0.5;
  slopes[i] = slope;
  const patch = noise(x, z, 13 * step, seed + 84);
  if (wet[i]) {
   counts.wet++;
   if (waterY - y <= 3) counts.shallow++;
  } else counts.land++;
  if (highWet[i] && !lowWet[i]) counts.tidal++;
  counts.lo = Math.min(counts.lo, y);
  counts.hi = Math.max(counts.hi, y);
  let material;
  if (field.layout) {
   material = field.terrainProfile===1?composedMaterial(field,i,y,slope,patch,waterY+alpineSnow):
    valleyMaterial(field,i,x,z,slope,patch,waterY+alpineSnow);
  } else if (kind === 'estuary') {
   const exposure = x / (width - 1) + 0.32 * patch;
   material = wet[i] || highWet[i]
    ? slope > 0.68 ? gravel : exposure > 0.59 || waterY - y <= 2 ? sand : mud
    : slope > 0.78 ? (patch > 0 ? andesite : stone)
      : y >= waterY && y <= waterY + 2 && exposure > 0.48 ? sand
        : patch > 0.16 ? soil : grass;
  } else if (kind === 'alpine') {
   const exposure = noise(x + z * 0.7, z, 24 * step, seed + 104);
   const snowLine = waterY + alpineSnow + 11 * patch + 16 * exposure - 7 * Math.tanh(dz * 0.5);
   material = wet[i] ? gravel
    : y > snowLine && slope < 1.04 ? snow
      : (slope > 0.84 || y > waterY + 59) ? patch > 0.08 ? andesite : (patch < -0.16 ? tuff : stone)
        : y <= waterY + 2 ? gravel : patch > 0.13 ? podzol : grass;
  } else {
   const bed = Math.floor(y - waterY + x * 0.057 - z * 0.025 + 8 * patch);
   const stratum = ((bed % 13) + 13) % 13;
   material = wet[i] ? (waterY - y <= 2 ? sand : gravel)
    : slope < 0.50 && y < waterY + 21 + 12 * patch ? sand
      : slope < 0.35 && y > waterY + 29 && patch > 0.13 ? soil
        : slope < 0.35 && patch < 0.09 ? sandRock
          : stratum < 2 ? sandRock : stratum < 6 ? clay : redRock;
  }
  surface[i] = material;
  if (material === snow) counts.snow++;
  if (rockSurface.has(material)) counts.rock++;
 }
 if(field.layout&&field.terrainProfile!==1)consolidateSlopeCover(field,surface,slopes,counts);
 return { surface, slopes, counts };
}

export function plant(field, step) {
 const { width, depth, waterY, kind, seed, ground, highWet, surface, slopes } = field;
 const trees = [];
 const spacing = Math.max(7, Math.round(Math.min(step, 1.35) * (kind === 'alpine' ? 9 : 8)));
 for (let z = 1; z + spacing < depth; z += spacing) for (let x = 1; x + spacing < width; x += spacing) {
  // Inset jitter preserves a minimum separation between adjacent sampling cells.
  const tx = x + Math.floor(spacing * (0.19 + 0.61 * random(x, z, seed + 143)));
  const tz = z + Math.floor(spacing * (0.19 + 0.61 * random(x, z, seed + 157)));
  const i = tz * width + tx, y = ground[i];
  if (highWet[i] || y <= (field.waterLevels?.[i]??waterY) + 2 || slopes[i] > 0.58) continue;
  if (kind === 'badlands' ? surface[i] !== soil : ![grass, soil, podzol].includes(surface[i])) continue;
  const grove = noise(tx, tz, 34 * step, seed + 167);
  const chance = kind === 'badlands' ? 0.44 : 0.87;
  const density=field.treeDensity?.[i]??1;
  if (!density || grove < -0.21 || random(tx, tz, seed + 173) > (chance + grove * 0.65) * density) continue;
  const biome = field.biome?.[i];
  const conifer = (kind === 'alpine' || biome === borealCode) && random(tx, tz, seed + 921) > 0.09;
  const tropical = biome === tropicalCode;
  const variant = Math.floor(random(tx, tz, seed + 181) * 3);
  const height = conifer ? 13 + 3 * variant : (tropical ? 10 : 6) + 2 * variant;
  const species = tropical ? 'jungle' : conifer ? 'spruce' : variant === 0 ? 'birch' : 'oak';
  trees.push({ x: tx, z: tz, y: y + 1, conifer, variant, height, species });
 }
 return trees;
}

export function generateTerrain(input = {}) {
 const field = dimensions(input);
 field.terrainProfile=input.terrainProfile??2;
 const { width, depth, kind, waterY } = field;
 const brushes=terrainStrokes(input.strokes??[],width,depth,terrainMaterials);
 const step = Math.max(0.63, Math.min(width, depth) / 192);
 field.elevation = new Float32Array(width * depth);
 field.connectedTarget = new Uint8Array(width * depth);
 const generator = classicGenerators[kind];
 field.arch = generator?.(field, step) ?? null;
 if (!generator) {
  field.flatBase=input.flat_base===true;
  field.layout = resolveTerrainLayout(kind, field.seed, input.layout, random);
  buildComposedTerrain(field, step, noise);
 }
 settleSlopes(field);
 sculptTerrain(field,brushes);
 field.ground = Int16Array.from(field.elevation, Math.floor);
 field.wet = flood(field.ground, field, waterY);
 field.lowWet = flood(field.ground, field, waterY - 2);
 field.highWet = flood(field.ground, field, waterY + 2);
 Object.assign(field, classify(field, step));
 paintTerrain(field,brushes,terrainMaterials);
 if(brushes.some(brush=>brush.kind==='material')){
  field.counts.rock=0;field.counts.snow=0;
  for(const material of field.surface){
   if(material===snow)field.counts.snow++;
   if(rockSurface.has(material))field.counts.rock++;
  }
 }
 field.trees = plant(field, step);
 return field;
}

export function terrainSolid(field, x, y, z) {
 if (x < 0 || x >= field.width || z < 0 || z >= field.depth || y > field.ground[z * field.width + x]) return false;
 const a = field.arch;
 if (!a || y < a.floor || y > a.floor + a.height || Math.abs(z - a.z) >= a.rz) return true;
 return square((x - a.x - (z - a.z) * 0.095) / a.rx) + square((y - a.floor) / a.height) >= 1;
}

function treeBlocks(field, minX, minZ, maxX, maxZ) {
 const wood = new Map(), leaves = new Map();
 const inWindow = (x, z) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
 function put(map, x, y, z, state) {
  if (!inWindow(x, z) || terrainSolid(field, x, y, z) || (field.wet[z * field.width + x] && y <= (field.waterLevels?.[z*field.width+x]??field.waterY))) return;
  map.set([x, y, z].join(','), { x, y, z, state });
 }
 for (const tree of field.trees) {
  const { x, y, z, height, conifer, variant, species } = tree;
  if (x < minX - 8 || z < minZ - 8 || x > maxX + 8 || z > maxZ + 8) continue;
  const leaf = 'minecraft:' + species + '_leaves[distance=7,persistent=true,waterlogged=false]';
  const log = axis => 'minecraft:' + species + '_log[axis=' + axis + ']';
  for (let h = 0; h < height; h++) put(wood, x, y + h, z, log('y'));
  const layers = conifer ? Math.floor(height / 3) : 3;
  for (let layer = 0; layer < layers; layer++) {
   const t = layer / layers;
   const level = conifer ? Math.round(height * blend(0.33, 0.99, t)) : height - 2 + layer * 2;
   const arms = conifer ? 3 : 4 - layer;
   for (let arm = 0; arm < arms; arm++) {
    const angle = variant + 2.4 * layer + 2 * Math.PI * arm / arms;
    const variation = random(x + arm, z + layer, field.seed);
    const length = conifer ? blend(4.2, 1.1, t) * (0.8 + 0.32 * variation)
     : (2.7 + variant * 0.52) * (1 - 0.40 * t) * (0.75 + 0.46 * variation);
    const ax = Math.cos(angle), az = Math.sin(angle);
    const tx = x + Math.round(ax * length), tz = z + Math.round(az * length);
    const radius = conifer ? blend(1.75, 1.03, t) : 1.85 + 0.8 * variation;
    if (layer < layers - 1 && arm === 1) {
     const dx = Math.abs(ax) >= Math.abs(az) ? Math.sign(ax) : 0;
     const dz = dx ? 0 : Math.sign(az);
     put(wood, x + dx, y + level, z + dz, log(dx ? 'x' : 'z'));
    }
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (let dy = -1; dy <= 1; dy++) {
     const edge = conifer ? 0 : 0.6 * random(tx + dx, tz + dz + dy, field.seed + 19);
     if (square(dx) + square(dz) + square(dy * 1.33) <= square(radius) - edge) {
      put(leaves, tx + dx, y + level + dy, tz + dz, leaf);
     }
    }
    for (let q = 0; q < length; q++) put(leaves, x + Math.round(q * ax), y + level, z + Math.round(q * az), leaf);
   }
  }
  put(leaves, x, y + height, z, leaf);
 }
 for (const key of wood.keys()) leaves.delete(key);
 return [...wood.values(), ...leaves.values()];
}

function* solidSpans(field,x,z,lo,hi,originX,originZ,state){
 if(lo>hi)return;
 const arch=field.arch;
 if(!arch||hi<arch.floor||lo>arch.floor+arch.height||Math.abs(z-arch.z)>=arch.rz){
  yield {x:x+originX,z:z+originZ,minY:lo,maxY:hi,state};
  return;
 }
 let start=lo;
 for(let y=lo;y<=hi;y++){
  if(terrainSolid(field,x,y,z))continue;
  if(start<y)yield {x:x+originX,z:z+originZ,minY:start,maxY:y-1,state};
  start=y+1;
 }
 if(start<=hi)yield {x:x+originX,z:z+originZ,minY:start,maxY:hi,state};
}

export function* terrainSpans(field, options = {}) {
 const {
  minX = 0, minZ = 0, maxX = field.width - 1, maxZ = field.depth - 1,
  bottomY = Math.min(field.waterY - 25, field.counts.lo), originX = 0, originZ = 0, vegetation = true
 } = options;
 if (![minX,minZ,maxX,maxZ,bottomY,originX,originZ].every(Number.isSafeInteger) ||
  minX < 0 || minZ < 0 || maxX >= field.width || maxZ >= field.depth || minX > maxX || minZ > maxZ ||
  bottomY < -64 || bottomY > field.counts.lo) throw Error('Invalid terrain output bounds');
 const height = field.ground;
 for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
  const i = z * field.width + x, surface = field.surface[i], top = height[i];
  const geology = field.geology?.[i];
  const mixedRock=field.terrainProfile!==1&&field.layout&&field.biome?.[i]!==aridCode;
  const floor = field.dunes?.[i] ? 'sandstone' : geology === limestoneCode ? (mixedRock?'stone':'calcite') : geology === volcanicCode ? 'blackstone'
   : field.kind === 'badlands' || geology === sedimentCode ? (mixedRock?'andesite':'terracotta') : 'stone';
  const sandyLake = field.lakeMargin?.[i] === sandyLakeMargin;
  const lakeBed = sandyLake && field.wet[i];
  const grassyBank = sandyLake && field.highWet[i] && surface === grass;
  const liningStart = grassyBank ? 2 : 1;
  const firstLayer=(lakeBed||grassyBank)?top-(liningStart+2):top-2;
  const topMaterial='minecraft:'+terrainMaterials[surface],subsoil=surface===grass||surface===podzol?'minecraft:dirt':topMaterial;
  yield* solidSpans(field,x,z,bottomY,firstLayer-1,originX,originZ,'minecraft:'+floor);
  for (let y = Math.max(bottomY,firstLayer); y <= top; y++) {
   const belowSurface = top - y;
   const lined = (lakeBed || grassyBank) && belowSurface >= liningStart && belowSurface < liningStart + 3;
   const state=belowSurface===0?topMaterial:lined?'minecraft:clay':belowSurface>2?'minecraft:'+floor:subsoil;
   yield* solidSpans(field,x,z,y,y,originX,originZ,state);
  }
  if (field.wet[i]) {
   const waterY=field.waterLevels?.[i]??field.waterY;
   if(top<waterY)yield {x:x+originX,z:z+originZ,minY:top+1,maxY:waterY,state:'minecraft:water[level=0]'};
  }
 }
 if (vegetation) for (let startZ = minZ; startZ <= maxZ; startZ += 64) {
  // Bound the tree overlap maps even when streaming an entire world.
  const endZ = Math.min(startZ + 63, maxZ);
  for (const b of treeBlocks(field, minX, startZ, maxX, endZ)) {
   yield {x:b.x+originX,z:b.z+originZ,minY:b.y,maxY:b.y,state:b.state};
  }
 }
}

export function* terrainBlocks(field,options){
 for(const {x,z,minY,maxY,state} of terrainSpans(field,options)){
  for(let y=minY;y<=maxY;y++)yield {x,y,z,state};
 }
}

export function terrainChunkWindow(field,cx,cz,[originX,originZ]){
 const minX=Math.max(0,cx*16-originX),minZ=Math.max(0,cz*16-originZ);
 const maxX=Math.min(field.width-1,cx*16+15-originX),maxZ=Math.min(field.depth-1,cz*16+15-originZ);
 return minX>maxX||minZ>maxZ?null:{minX,minZ,maxX,maxZ,originX,originZ,bottomY:-64};
}

const colours = [
 [216,194,142],[161,151,125],[103,91,77],[92,122,66],[118,121,115],[100,111,108],
 [100,110,100],[157,96,69],[169,105,71],[208,172,115],[234,237,237],[124,102,70],[100,89,57],
 [209,206,188],[72,71,77],[54,49,57],[135,103,73]
];
export function terrainPreviewPpm(field) {
 const { width, depth, wet, ground, surface, waterY } = field;
 const bytes = Buffer.alloc(3 * width * depth);
 for (let i = 0; i < ground.length; i++) {
  const deep = clamp(((field.waterLevels?.[i]??waterY) - ground[i]) / 14);
  const colour = wet[i] ? [blend(85, 29, deep), blend(153, 78, deep), blend(158, 112, deep)] : colours[surface[i]];
  const shadow = i >= width && i % width ? clamp(1 + 0.065 * (ground[i-width] + ground[i-1] - 2 * ground[i]), 0.70, 1.2) : 1;
  for (let n = 0; n < 3; n++) bytes[3*i+n] = clamp(Math.round(colour[n] * (wet[i] ? 1 : shadow)), 0, 255);
 }
 for (const { x, z } of field.trees) bytes.set([44, 77, 47], 3 * (z * width + x));
 return Buffer.concat([Buffer.from('P6\n' + width + ' ' + depth + '\n255\n'), bytes]);
}

function exportBlocks(field, { file, ...bounds }) {
 if (typeof file !== 'string' || !file) throw Error('blocks.file must name a new JSON Lines file');
 const fd = fs.openSync(file, 'wx');
 let buffer = '', count = 0;
 try {
  for (const block of terrainBlocks(field, bounds)) {
   buffer += JSON.stringify(block) + '\n';
   count++;
   if (buffer.length >= 65536) {
    fs.writeFileSync(fd, buffer, 'utf8');
    buffer = '';
   }
  }
  if (buffer) fs.writeFileSync(fd, buffer, 'utf8');
  return count;
 } finally {
  fs.closeSync(fd);
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 try {
  const options = JSON.parse(process.argv[2] ?? '{}');
  const start = performance.now(), field = generateTerrain(options);
  const generationMs = Math.round((performance.now() - start) * 10) / 10;
  if (options.preview) fs.writeFileSync(options.preview, terrainPreviewPpm(field), { flag: 'wx' });
  const blocks = options.blocks ? exportBlocks(field, options.blocks) : undefined;
  console.log(JSON.stringify({ kind: field.kind, seed: field.seed, size: [field.width, field.depth],
   generationMs, waterY: field.waterY, ...field.counts, trees: field.trees.length, arch: field.arch, layout: field.layout, blocks }));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
