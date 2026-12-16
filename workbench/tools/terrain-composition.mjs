const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const blend = (a, b, t) => a + (b - a) * t;
function smooth(value) {
 const t = clamp(value);
 return t * t * (3 - 2 * t);
}

export const climates = ['temperate', 'boreal', 'arid', 'tropical'];
export const rocks = ['stone', 'limestone', 'volcanic', 'sedimentary'];
export const sandyLakeMargin = 2;
const defaultRock = { ridge: 'stone', tower: 'limestone', island: 'stone', dunes: 'sedimentary', plateau: 'sedimentary', volcano: 'volcanic' };
const sides = ['north', 'east', 'south', 'west'];
const form = (type, x, z, rx, rz, relief, bearing = 0) => ({ type, center: [x, z], radius: [rx, rz], relief, bearing });
const channel = (width, depth, points, source = true) => ({ width, depth, points, source });

const layouts = {
 karst: {
  climate: 'tropical', baseHeight: 6,
  landforms: [
   form('ridge', 0.19, 0.37, 0.27, 0.24, 29, 54),
   form('tower', 0.25, 0.22, 0.104, 0.081, 93, 28),
   form('tower', 0.31, 0.39, 0.069, 0.11, 74, -30),
   form('tower', 0.73, 0.29, 0.11, 0.084, 110, 70),
   form('tower', 0.81, 0.49, 0.067, 0.094, 72, 23),
   form('tower', 0.71, 0.69, 0.104, 0.075, 91, -32),
   form('tower', 0.36, 0.75, 0.089, 0.11, 82, 37)
  ],
  water: { channels: [channel(0.032, 6, [[0.56, 0], [0.48, 0.27], [0.55, 0.52], [0.48, 0.76], [0.54, 1]])] }
 },
 archipelago: {
  climate: 'tropical', baseHeight: -11,
  landforms: [
   form('island', 0.28, 0.33, 0.31, 0.18, 49, 42),
   form('ridge', 0.28, 0.32, 0.136, 0.08, 67, 42),
   form('island', 0.68, 0.28, 0.20, 0.13, 37, -32),
   form('island', 0.74, 0.69, 0.24, 0.16, 42, 44),
   form('island', 0.43, 0.79, 0.12, 0.084, 32, 33),
   form('island', 0.32, 0.61, 0.075, 0.047, 22, 45),
   form('island', 0.66, 0.53, 0.06, 0.037, 19, -8)
  ],
  water: { ocean: sides }
 },
 delta: {
  climate: 'temperate', baseHeight: 3,
  landforms: [
   form('ridge', 0.12, 0.17, 0.26, 0.17, 25, 28),
   form('ridge', 0.16, 0.85, 0.24, 0.16, 22, -26),
   form('island', 0.72, 0.47, 0.36, 0.35, 5, 18),
   form('island', 0.83, 0.26, 0.12, 0.065, 8, 22)
  ],
  water: { ocean: ['east'], channels: [
   channel([0.040, 0.047, 0.043, 0.092], 11, [[0, 0.51], [0.37, 0.46], [0.60, 0.60], [1, 0.67]]),
   channel([0.026, 0.018, 0.052], 7, [[0.37, 0.46], [0.67, 0.32], [1, 0.16]], false),
   channel([0.019, 0.010, 0.036], 5, [[0.60, 0.60], [0.75, 0.79], [1, 0.85]], false),
   channel([0.013, 0.009, 0.036], 4, [[0.67, 0.32], [0.83, 0.45], [1, 0.40]], false)
  ] }
 },
 dunes: {
  climate: 'arid', baseHeight: 4,
  landforms: [
   form('dunes', 0.49, 0.52, 0.74, 0.69, 37, 42),
   form('plateau', 0.18, 0.22, 0.21, 0.14, 42, -18),
   form('plateau', 0.77, 0.84, 0.23, 0.12, 30, -32)
  ]
 },
 valley: {
  climate: 'temperate', baseHeight: 7,
  landforms: [
   form('ridge', 0.24, 0.23, 0.32, 0.17, 84, -18),
   form('ridge', 0.70, 0.23, 0.29, 0.19, 66, 2),
   form('ridge', 0.37, 0.82, 0.31, 0.21, 67, 18),
   form('plateau', 0.78, 0.80, 0.23, 0.18, 28, -24)
  ],
  water: { channels: [
   channel([0.036, 0.030, 0.036, 0.040, 0.047], 7, [[0, 0.51], [0.24, 0.54], [0.47, 0.44], [0.72, 0.57], [1, 0.52]]),
   channel([0.016, 0.021, 0.022], 4, [[0.62, 0.34], [0.62, 0.49], [0.72, 0.57]], false)
  ] }
 },
 volcanic: {
  climate: 'boreal', baseHeight: 5,
  landforms: [
   form('volcano', 0.57, 0.49, 0.36, 0.32, 112, -8),
   form('ridge', 0.24, 0.30, 0.26, 0.15, 34, 66),
   form('plateau', 0.28, 0.73, 0.17, 0.14, 25, 20),
   form('ridge', 0.78, 0.76, 0.22, 0.14, 36, -40)
  ],
  water: { lakes: [{ center: [0.21, 0.51], radius: [0.13, 0.058], depth: 9 }] }
 }
};

export const composedKinds = [...Object.keys(layouts), 'mixed'];
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const pair = (value, min, max) => Array.isArray(value) && value.length === 2 && value.every(n => finite(n, min, max));
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const group = (value, count) => Array.isArray(value) && value.length <= count;
const emptyWater = { ocean: [], channels: [], lakes: [] };

function rotate([x, z], turns) {
 switch (turns) {
  case 1: return [1 - z, x];
  case 2: return [1 - x, 1 - z];
  case 3: return [z, 1 - x];
  default: return [x, z];
 }
}

function mixedLayout(seed, random) {
 const sample = key => random(key, 419, seed);
 const dry = sample(0) < 0.30, coastal = !dry && sample(1) < 0.64;
 const climate = dry ? 'arid' : climates.slice(0, 2).concat('tropical')[Math.floor(3 * sample(2))];
 const primary = dry ? 'plateau' : climate === 'tropical' ? 'tower' : sample(3) < 0.33 ? 'volcano' : 'ridge';
 const groupZ = 0.21 + 0.58 * sample(4);
 const landforms = [form(primary, 0.25, groupZ, 0.18 + 0.12 * sample(5), 0.13 + 0.13 * sample(6), 53 + 45 * sample(7), 15)];
 const companions = 1 + Math.floor(3 * sample(8));
 for (let i = 0; i < companions; i++) {
  const z = 0.15 + (0.70 * (i + 0.35) / companions);
  const type = primary === 'volcano' ? 'ridge' : primary;
  landforms.push(form(type, 0.13 + 0.25 * sample(21 + i), z, 0.09 + 0.07 * sample(25 + i), 0.10, 30 + 34 * sample(30 + i), -27));
 }
 if (dry) {
  landforms.push(form('dunes', 0.68, 0.52, 0.49, 0.57, 26 + 17 * sample(9), 48));
  const lakes = sample(12) < 0.55 ? [{ center: [0.64, 0.34 + 0.40 * sample(13)], radius: [0.068, 0.039], depth: 5 }] : [];
  return { climate, baseHeight: 5, landforms, water: { lakes } };
 }
 const mouth = 0.45 + 0.17 * sample(10);
 const main = [[0.22, groupZ < 0.5 ? 0.70 : 0.27], [0.49, 0.48 + 0.15 * sample(11)], [0.73, mouth + 0.09], [1, mouth]];
 landforms.push(form(coastal ? 'island' : 'plateau', 0.71, 0.22, 0.22, 0.14, coastal ? 16 : 29, -29));
 if (coastal) landforms.push(form('island', 0.74, 0.80, 0.24, 0.13, 14 + 7 * sample(14), 22));
 const channels = [channel([0.024, 0.029, 0.035, coastal ? 0.068 : 0.039], 7, main)];
 if (coastal) channels.push(channel([0.015, 0.024, 0.035], 5, [main[2], [0.86, 0.34], [1, 0.27]], false));
 return { climate, baseHeight: coastal ? 4 : 8, landforms, water: { ocean: coastal ? ['east'] : [], channels } };
}

export function resolveTerrainLayout(kind, seed, override, random) {
 if (override !== undefined && !object(override)) throw Error('Invalid terrain layout');
 const preset = kind === 'mixed' ? mixedLayout(seed, random) : layouts[kind];
 const turns = Math.floor(4 * random(51, 4, seed));
 const point = p => rotate(p, turns);
 const presetForms = preset?.landforms.map((entry, i) => {
  const shift = entry.type === 'dunes' ? 0.018 : 0.064;
  const center = entry.center.map((n, axis) => clamp(n + shift * (random(i, axis + 27, seed) - 0.5)));
  const bearing = (entry.bearing + turns * 90 + 38 * (random(i, 31, seed) - 0.5)) % 360;
  return { ...entry, center: point(center),
   relief: entry.relief * (0.84 + 0.30 * random(i, 33, seed)),
   bearing };
 }) ?? [];
 const presetWater = {
  ocean: preset?.water?.ocean?.map(side => sides[(sides.indexOf(side) + turns) % sides.length]) ?? [],
  channels: preset?.water?.channels?.map(entry => ({ ...entry, points: entry.points.map(point) })) ?? [],
  lakes: preset?.water?.lakes?.map(entry => ({ ...entry, center: point(entry.center), bearing: 90 * turns })) ?? []
 };
 const { climate = preset?.climate ?? 'temperate', baseHeight = preset?.baseHeight ?? 5,
  landforms = presetForms, water = presetWater } = override ?? {};
 if (!climates.includes(climate) || !finite(baseHeight, -22, 30) || !group(landforms, 24) || !object(water)) {
  throw Error('Invalid climate, baseHeight, landforms or water');
 }
 const forms = landforms.map((entry, i) => {
  if (!object(entry)) throw Error('Invalid landform ' + i);
  const { type, center, radius, relief, bearing = 0, rock = defaultRock[type], climate: localClimate = climate } = entry;
  if (!Object.hasOwn(defaultRock, type) || !pair(center, 0, 1) || !pair(radius, 0.025, 1) ||
    !finite(relief, 1, 135) || !finite(bearing, -360, 360) || !rocks.includes(rock) || !climates.includes(localClimate)) {
   throw Error('Invalid landform ' + i);
  }
  return { type, center: [...center], radius: [...radius], relief, bearing, rock, climate: localClimate };
 });
 const { ocean = emptyWater.ocean, channels = emptyWater.channels, lakes = emptyWater.lakes } = water;
 if (!group(ocean, 4) || !ocean.every(side => sides.includes(side)) || !group(channels, 8) || !group(lakes, 8)) {
  throw Error('Invalid water layout');
 }
 const routes = channels.map((entry, i) => {
  if (!object(entry)) throw Error('Invalid channel ' + i);
  const { points, width = 0.030, depth = 6, source = true } = entry;
  if (!group(points, 10) || points.length < 2 || !points.every(p => pair(p, 0, 1)) ||
   !finite(depth, 3, 21) || typeof source !== 'boolean' ||
   !(finite(width, 0.009, 0.15) || Array.isArray(width) && width.length === points.length && width.every(w => finite(w, 0.009, 0.15)))) {
   throw Error('Invalid channel ' + i);
  }
  return { points: points.map(p => [...p]), width: Array.isArray(width) ? [...width] : width, depth, source };
 });
 const basins = lakes.map((entry, i) => {
  if (!object(entry)) throw Error('Invalid lake ' + i);
  const { center, radius, depth = 8, bearing = 0 } = entry;
  if (!pair(center, 0, 1) || !pair(radius, 0.018, 0.4) || !finite(depth, 3, 21) || !finite(bearing, -360, 360)) {
   throw Error('Invalid lake ' + i);
  }
  return { center: [...center], radius: [...radius], depth, bearing };
 });
 return { climate, baseHeight, landforms: forms, water: { ocean: [...new Set(ocean)], channels: routes, lakes: basins } };
}

const duneFrequency = 4.15, leeFraction = 0.34;

function duneRise(entry, r, x, z, ripple) {
 const phase = duneFrequency * (z + 0.10 * Math.sin(x * 5.3 + ripple) + 0.08 * ripple) + 0.06 * Math.sin(z * 12 + x * 5);
 const windward = 1 - leeFraction;
 const cross = phase - Math.floor(phase);
 const slip = cross < windward ? smooth(cross / windward) : 1 - smooth((cross - windward) / leeFraction);
 const mound = entry.relief * (0.39 + 0.05 * ripple);
 return (1 - smooth(r)) * (mound + entry.duneHeight * slip);
}

function landformRise(entry, r, x, z, ripple, rough, terrainProfile) {
 const { type, relief } = entry;
 if (type === 'dunes') return duneRise(entry, r, x, z, ripple);
 if (type === 'ridge') {
  if(terrainProfile===1)return relief * (1 - smooth(r)) * (0.83 + 0.18 * Math.cos(8 * x + 9 * z + 4 * ripple + 2 * Math.sin(5 * z)));
  // Follow the crest along its length. Across the ridge, merge unequal shoulders into the surrounding land.
  const across=z-(0.09*Math.sin(x*3.8)+0.13*ripple)*(1-Math.abs(x));
  const shoulder=across<0?1.13:0.91;
  const core=1-smooth(Math.hypot(x,across/shoulder));
  const crest=0.86+0.12*Math.cos(x*7+2.6*ripple)+0.08*rough;
  return relief*blend(core,1-smooth(r),smooth((r-0.7)/0.3))*crest;
 }
 if (type === 'tower') {
  const crown = (1 - smooth((r - 0.12) / 0.87)) ** 0.56;
  return relief * (crown * (0.93 + 0.15 * rough + 0.10 * z) + 0.19 * smooth((1 - r) / 0.25) * smooth(r / 0.70));
 }
 if (type === 'island') return relief * (1 - smooth(r)) ** 1.35;
 if (type === 'plateau') return relief * (1 - 0.68 * smooth((r - 0.51) / 0.31) - 0.32 * smooth((r - 0.82) / 0.18));
 const summit = smooth((r - 0.12) / 0.19) * (1 - smooth((r - 0.31) / 0.69));
 return relief * (summit * (0.82 + 0.22 * ripple + 0.20 * rough) + 0.36 * (1 - smooth(r)));
}

function paintRelief(field, step, noise) {
 const { width, depth, seed, waterY, elevation, layout } = field;
 const { baseHeight, landforms, climate } = layout;
 const scale = clamp(Math.sqrt(Math.min(width, depth) / 360), 0.49, 1.23);
 const verticalScale = baseHeight < 0 ? Math.max(0.82, scale) : scale;
 const codes = landforms.map(entry => {
  const radians = entry.bearing * Math.PI / 180;
  const cosine = Math.cos(radians), sine = Math.sin(radians);
  // Size the slip face in world blocks, also when the map or the dune field is narrow.
  const duneSpacing = entry.radius[1] / (duneFrequency * Math.hypot(sine / (width - 1), cosine / (depth - 1)));
  const duneHeight = Math.min(entry.relief * 0.43, 0.32 * leeFraction * duneSpacing / verticalScale);
  return { ...entry, inverseX: 1 / entry.radius[0], inverseZ: 1 / entry.radius[1], cosine, sine, duneHeight,
   geology: rocks.indexOf(entry.rock), biome: climates.indexOf(entry.climate) };
 });
 const baseBiome = climates.indexOf(climate);
 field.geology = new Uint8Array(elevation.length);
 field.biome = new Uint8Array(elevation.length);
 field.dunes = new Uint8Array(elevation.length);
 for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
  const i = z * width + x;
  const rough = noise(x, z, 24 * step, seed + 214), ripple = noise(x + 0.38 * z, z, 59 * step, seed + 251);
  const fine = noise(x, z, 7 * step, seed + 200);
  const u = x / (width - 1) + 0.039 * ripple + 0.013 * fine;
  const v = z / (depth - 1) + 0.042 * rough + 0.010 * fine;
  let high = 0, dominant;
  for (const entry of codes) {
   const dx = u - entry.center[0], dz = v - entry.center[1];
   const lx = (dx * entry.cosine + dz * entry.sine) * entry.inverseX;
   const lz = (dz * entry.cosine - dx * entry.sine) * entry.inverseZ;
   const r2 = lx * lx + lz * lz;
   if (r2 >= 1) continue;
   const r = Math.sqrt(r2);
   const rise = landformRise(entry, r, lx, lz, ripple, rough, field.terrainProfile);
   if (rise > high) {
    high = rise;
    dominant = entry;
   }
  }
  const raised = high > 2.5;
  field.geology[i] = raised ? dominant.geology : 0;
  field.biome[i] = raised ? dominant.biome : baseBiome;
  field.dunes[i] = raised && dominant.type === 'dunes' ? 1 : 0;
  // Keep low islands and the continental shelf at a usable elevation on small maps.
  // Leave volume below the Java build limit for vegetation.
  const seafloor = baseHeight < 0 && high < 4;
  const detail = field.flatBase&&!raised ? 0 : seafloor ? 1.7 * rough + 0.6 * fine + 4 * ripple
   : field.dunes[i] ? 2.4 * rough + fine + 4 * ripple : 5 * rough + 3 * fine + 5 * ripple;
  elevation[i] = Math.min(298, waterY + baseHeight + high * verticalScale + detail);
 }
}

function paintLegacyStroke(field, baseElevation, a, b, radiusA, radiusB, depth, protectedCore) {
 const { width, elevation, connectedTarget, waterY } = field;
 const dx = b[0] - a[0], dz = b[1] - a[1], distance2 = dx * dx + dz * dz;
 const maxRadius = Math.max(radiusA, radiusB);
 const minX = Math.max(0, Math.floor(Math.min(a[0], b[0]) - maxRadius));
 const maxX = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0]) + maxRadius));
 const minZ = Math.max(0, Math.floor(Math.min(a[1], b[1]) - maxRadius));
 const maxZ = Math.min(field.depth - 1, Math.ceil(Math.max(a[1], b[1]) + maxRadius));
 for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
  const t = distance2 ? clamp(((x - a[0]) * dx + (z - a[1]) * dz) / distance2) : 0;
  const ux = x - a[0] - t * dx, uz = z - a[1] - t * dz;
  const r2 = ux * ux + uz * uz, radius = blend(radiusA, radiusB, t);
  if (r2 >= radius * radius) continue;
  const i = z * width + x;
  const core = Math.min(radius * 0.55, 2.0);
  const bank = smooth((Math.sqrt(r2) - core) / (radius - core));
  const bed = blend(waterY - depth, Math.max(waterY + 1.5, baseElevation[i]), bank);
  elevation[i] = Math.min(elevation[i], bed);
  if (protectedCore && r2 <= core * core) connectedTarget[i] = 1;
 }
}

function paintValley(field, a, b, depth, source, reach) {
 const {width,elevation,connectedTarget,riverBanks,waterY}=field;
 const dx=b[0]-a[0],dz=b[1]-a[1],distance2=dx*dx+dz*dz;
 const extent=Math.max(a[2],b[2])*1.22+reach;
 const minX=Math.max(0,Math.floor(Math.min(a[0],b[0])-extent));
 const maxX=Math.min(width-1,Math.ceil(Math.max(a[0],b[0])+extent));
 const minZ=Math.max(0,Math.floor(Math.min(a[1],b[1])-extent));
 const maxZ=Math.min(field.depth-1,Math.ceil(Math.max(a[1],b[1])+extent));
 for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
  const t=distance2?clamp(((x-a[0])*dx+(z-a[1])*dz)/distance2):0;
  const ux=x-a[0]-t*dx,uz=z-a[1]-t*dz;
  const side=Math.sign(dx*uz-dz*ux)*blend(a[3],b[3],t);
  const radius=blend(a[2],b[2],t)*(1+0.22*side);
  const distance=Math.hypot(ux,uz),bank=distance-radius;
  if(bank>=reach)continue;
  const i=z*width+x;
  const shelf=radius*(0.66-0.14*side);
  // A deep central channel rises to shallow water, then a low bank joins the valley shoulder.
  const bottom=waterY-depth;
  const y=distance<shelf?blend(bottom,waterY-1.6,smooth(distance/shelf)):
   bank<0?blend(waterY-1.6,waterY,clamp((distance-shelf)/(radius-shelf))):
   waterY+0.82*bank-(1-Math.exp(-bank/9))*4.8;
  elevation[i]=Math.min(elevation[i],y);
  if(bank>=0&&bank<13)riverBanks[i]=Math.max(riverBanks[i],1-bank/13);
  if(source&&distance<=Math.min(radius*.45,2))connectedTarget[i]=1;
 }
}

function valleyBends(curve){
 return curve.map(([x,z,width],i)=>{
  const before=curve[Math.max(0,i-2)],after=curve[Math.min(curve.length-1,i+2)];
  const ax=x-before[0],az=z-before[1],bx=after[0]-x,bz=after[1]-z;
  const turn=(ax*bz-az*bx)/(Math.hypot(ax,az)*Math.hypot(bx,bz)||1);
  return [x,z,width,clamp(turn*2.7,-1,1)];
 });
}

function centerline(points) {
 const curve = [points[0]];
 for (let i = 0; i + 1 < points.length; i++) {
  const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(i + 2, points.length - 1)];
  for (let part = 1; part <= 4; part++) {
   const t = part / 4;
   curve.push(b.map((v, j) => {
    if (j === 2) return blend(v, c[j], t);
    const p = a[j], n = c[j], f = d[j];
    return v + 0.5 * t * ((n - p) + t * ((2 * p - 5 * v + 4 * n - f) + t * (3 * (v - n) + f - p)));
   }));
  }
 }
 return curve;
}

function paintLake(field, baseElevation, basin, center, span, step, noise) {
 const { width, depth, waterY, seed, elevation, lakeMargin, dunes, layout } = field;
 const [cx, cz] = center, [rx, rz] = basin.radius.map(n => n * span);
 const angle = basin.bearing * Math.PI / 180, sine = Math.sin(angle), cosine = Math.cos(angle);
 const sandy = layout.climate === 'arid' || dunes[Math.round(cz) * width + Math.round(cx)] === 1;
 const fringe = sandy ? clamp(span * 0.088, 24, 54) : 0;
 const apron = clamp(span * 0.043, 6, 19);
 const reach = Math.max(rx, rz) * (sandy ? 1.13 : 1.39) + fringe;
 for (let z = Math.max(0, Math.floor(cz - reach)); z <= Math.min(depth - 1, Math.ceil(cz + reach)); z++) {
  for (let x = Math.max(0, Math.floor(cx - reach)); x <= Math.min(width - 1, Math.ceil(cx + reach)); x++) {
   const dx = x - cx, dz = z - cz, i = z * width + x;
   const along = dx * cosine + dz * sine, across = dz * cosine - dx * sine;
   const r = Math.hypot(along / rx, across / rz);
   const edge = r + 0.17 * noise(x, z, 9 * step, seed + 296);
   if (!sandy) {
    if (edge < 1.28 && lakeMargin[i] === 0) lakeMargin[i] = 1;
    if (edge < 1) elevation[i] = Math.min(elevation[i], blend(waterY - basin.depth, baseElevation[i], smooth((edge - 0.55) / 0.45)));
    continue;
   }
   const radialScale = r > 0 ? Math.hypot(dx, dz) / r : Math.min(rx, rz);
   const shoreDistance = (edge - 1) * radialScale;
   if (shoreDistance >= fringe) continue;
   const openSide = r > 0 ? (along / rx) / r : 0;
   const shelfWidth = apron * (1 + 0.25 * openSide);
   if (shoreDistance < shelfWidth + 5) lakeMargin[i] = sandyLakeMargin;
   if (shoreDistance <= 0) {
    // A shallow toe widens to deeper water near the center.
    const inward = -shoreDistance;
    const deep = smooth((inward - 1.2) / Math.max(1, Math.min(rx, rz) * 0.74));
    const waterDepth = Math.min(basin.depth, 0.32 * inward + deep * basin.depth);
    elevation[i] = Math.min(elevation[i], waterY - waterDepth);
   } else {
    // Cut down the dune toes at the waterline and blend back into the existing field.
    const aboveApron = Math.max(0, shoreDistance - shelfWidth);
    const grade = waterY + 0.20 * shoreDistance + 0.28 * aboveApron * smooth(aboveApron / 10);
    const blendBack = smooth((shoreDistance - 0.56 * fringe) / (0.44 * fringe));
    elevation[i] = Math.min(elevation[i], blend(grade, baseElevation[i], blendBack));
   }
  }
 }
}

function paintWater(field, step, noise) {
 const { width, depth, waterY, elevation, seed, layout } = field;
 const { ocean, channels, lakes } = layout.water;
 const sources = new Set();
 const horizontal = side => side === 'north' || side === 'south';
 const shoreWidth = Math.min(width, depth) * (ocean.length === 4 ? 0.045 : 0.21);
 for (const side of ocean) {
  const along = horizontal(side) ? width : depth, inward = horizontal(side) ? depth : width;
  for (let j = 0; j < along; j++) {
   const beach = shoreWidth * (0.82 + 0.52 * noise(j, sides.indexOf(side), 38 * step, seed + 277));
   for (let d = 0; d <= beach && d < inward; d++) {
    const k = side === 'east' || side === 'south' ? inward - d - 1 : d;
    const i = horizontal(side) ? k * width + j : j * width + k;
    const lip = smooth(d / beach);
    elevation[i] = Math.min(elevation[i], blend(waterY - 13, Math.max(waterY + 2, elevation[i]), lip));
    if (d === 0) sources.add(i);
   }
  }
 }
 const position = ([u, v]) => [u * (width - 1), v * (depth - 1)];
 const addSource = ([x, z]) => sources.add(Math.round(z) * width + Math.round(x));
 const span = Math.min(width, depth);
 const baseElevation = channels.length || lakes.length ? elevation.slice() : elevation;
 const legacy=field.terrainProfile===1;
 let reach=0;
 if(channels.length&&!legacy){
  field.riverBanks=new Float32Array(elevation.length);
  let highest=waterY;
  for(const height of baseElevation)highest=Math.max(highest,height);
  reach=Math.max(17,Math.ceil((highest-waterY+4.8)/.82)+1);
 }
 for (const route of channels) {
  const widths = Array.isArray(route.width) ? route.width : route.points.map(() => route.width);
  const curve = centerline(route.points.map((p, i) => [...position(p), Math.max(4, span * widths[i])]));
  const [u, v] = route.points[0], [endU, endV] = route.points.at(-1);
  const streamSeed = seed + Math.round(7919 * u + 6857 * v + 5153 * endU + 3671 * endV);
  for (let i = 1; i + 1 < curve.length; i++) {
   if (i % 4 === 0) continue; // Control points also serve as confluences.
   const [x, z, localWidth] = curve[i];
   const wobble = Math.min(0.02 * span, localWidth * 0.75);
   curve[i][0] = clamp(x + wobble * noise(x, z, 28 * step, streamSeed + 280), 0, width - 1);
   curve[i][1] = clamp(z + wobble * noise(x, z, 23 * step, streamSeed + 281), 0, depth - 1);
  }
  const sections=legacy?curve:valleyBends(curve);
  for (let i = 1; i < sections.length; i++) {
   const a=sections[i-1],b=sections[i];
   if(legacy)paintLegacyStroke(field,baseElevation,a,b,a[2],b[2],route.depth,route.source);
   else paintValley(field,a,b,route.depth,route.source,reach);
  }
  if (route.source) addSource(curve[0]);
 }
 if (lakes.length) field.lakeMargin = new Uint8Array(elevation.length);
 for (const basin of lakes) {
  const center = position(basin.center);
  paintLake(field, baseElevation, basin, center, span, step, noise);
  addSource(center);
 }
 field.waterSeeds = Int32Array.from(sources);
}

export function buildComposedTerrain(field, step, noise) {
 paintRelief(field, step, noise);
 paintWater(field, step, noise);
}
