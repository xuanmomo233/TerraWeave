import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateTerrain, terrainBlocks, terrainKinds, terrainMaterials, terrainPreviewPpm, terrainSolid } from './terrain-generator.mjs';

test('flat terrain brushes apply in order, keep untouched land and feed the same exported blocks',()=>{
 const options={kind:'custom',flat_base:true,width:96,depth:96,seed:7};
 const initial=generateTerrain(options);
 assert.equal(initial.counts.lo,initial.counts.hi);
 const strokes=[
  {kind:'raise',points:[[20,10],[20,42]],radius:12,feather:6,amount:18},
  {kind:'level',shape:'polygon',points:[[18,24],[24,24],[24,35],[18,35]],height:80},
  {kind:'material',shape:'polygon',points:[[18,24],[24,24],[24,35],[18,35]],material:'andesite',min_y:80},
 ];
 const painted=generateTerrain({...options,strokes}),i=28*96+20;
 assert.equal(painted.ground[i],80);
 assert.equal(terrainMaterials[painted.surface[i]],'andesite');
 assert.equal(painted.ground[94*96+93],initial.counts.lo);
 const blocks=[...terrainBlocks(painted,{minX:20,maxX:20,minZ:28,maxZ:28,bottomY:50,vegetation:false})];
 assert.deepEqual(blocks.at(-1),{x:20,y:80,z:28,state:'minecraft:andesite'});
 const smoothed=generateTerrain({...options,strokes:[...strokes,{kind:'smooth',points:[[18,23]],radius:3,strength:1}]});
 assert.notEqual(smoothed.elevation[23*96+18],painted.elevation[23*96+18]);
});

test('automatic terrain selection reaches every preset and preserves the intended water and tree placement', () => {
 const kinds = new Set();
 for (let seed = 0; seed < 64; seed++) {
  const field = generateTerrain({ seed, width: 97, depth: 113 });
  const { width, depth, kind, ground, wet, lowWet, highWet, waterY, connectedTarget, counts } = field;
  kinds.add(kind);
  assert.ok(counts.land > 0, kind);
  if (field.waterSeeds?.length === 0) assert.equal(counts.wet, 0);
  else assert.ok(counts.wet > 0, kind);
  assert.equal(counts.wet + counts.land, width * depth);
  for (let i = 0; i < ground.length; i++) {
   assert.ok(lowWet[i] <= wet[i] && wet[i] <= highWet[i], 'water extent must grow with level');
   if (wet[i]) assert.ok(ground[i] < waterY, 'water must have space above ground');
   if (connectedTarget[i]) assert.equal(wet[i], 1, `${kind} seed ${seed}, dry channel at ${i}`);
  }
  for (const tree of field.trees) {
   const i = tree.z * width + tree.x;
   assert.equal(tree.y, ground[i] + 1, 'tree is anchored on the surface');
   assert.equal(highWet[i], 0, 'tree root should not be in the high-water area');
   assert.ok(terrainSolid(field, tree.x, tree.y - 1, tree.z));
  }
 }
 assert.deepEqual(kinds, new Set(terrainKinds));
 const options = { width: 161, depth: 117 };
 const first = generateTerrain(options);
 const repeated = generateTerrain({ ...options, seed: first.seed });
 assert.deepEqual(first, repeated);
 assert.deepEqual(terrainPreviewPpm(first), terrainPreviewPpm(repeated));
});

test('badlands arch produces an actual opening through a supported mesa', () => {
 const field = generateTerrain({ kind: 'badlands', seed: 0, width: 256, depth: 192 });
 const { x, z, floor, height } = field.arch;
 const ix = Math.round(x), iz = Math.round(z);
 assert.equal(terrainSolid(field, ix, floor - 1, iz), true);
 assert.equal(terrainSolid(field, ix, floor + 1, iz), false);
 assert.equal(terrainSolid(field, ix, floor + height + 1, iz), true);
 const column = [...terrainBlocks(field, { minX: ix, maxX: ix, minZ: iz, maxZ: iz, vegetation: false })];
 assert.ok(column.some(b => b.y === floor - 1));
 assert.ok(!column.some(b => b.y === floor + 1));
 assert.ok(column.some(b => b.y === floor + height + 1));
});

test('rectangular exports preserve block states across window and stream boundaries', () => {
 const field = generateTerrain({ kind: 'alpine', seed: 5, width: 256, depth: 192 });
 const tree = field.trees.find(t => t.conifer && t.x > 11 && t.z >= 64 && t.x < 244 && t.z < 180);
 assert.ok(tree && tree.height >= 13, 'find a tall conifer for boundary test');
 const options = { minX: tree.x - 11, maxX: tree.x + 11, minZ: tree.z - 64, maxZ: tree.z + 11, originX: -480, originZ: 241 };
 const asMap = blocks => {
  const cells = new Map();
  for (const b of blocks) {
   const key = `${b.x},${b.y},${b.z}`;
   assert.ok(!cells.has(key), 'duplicate block');
   cells.set(key, b.state);
  }
  return cells;
 };
 const full = asMap(terrainBlocks(field, options));
 const split = asMap([
  ...terrainBlocks(field, { ...options, maxX: tree.x - 1 }),
  ...terrainBlocks(field, { ...options, minX: tree.x, maxZ: tree.z - 1 }),
  ...terrainBlocks(field, { ...options, minX: tree.x, minZ: tree.z })
 ]);
 assert.deepEqual(split, full);
 assert.equal(full.get(`${tree.x + options.originX},${tree.y},${tree.z + options.originZ}`), 'minecraft:spruce_log[axis=y]');
 const coast = generateTerrain({ kind: 'estuary', seed: 1, width: 97, depth: 113 });
 const i = coast.wet.indexOf(1);
 const x = i % coast.width, z = Math.floor(i / coast.width);
 const column = [...terrainBlocks(coast, { minX: x, maxX: x, minZ: z, maxZ: z, vegetation: false })];
 assert.equal(column.at(-1).y, coast.waterY);
 assert.equal(column.filter(b => b.state === 'minecraft:water[level=0]').length, coast.waterY - coast.ground[i]);
});

test('invalid dimensions, seeds and export bounds are rejected', () => {
 assert.throws(() => generateTerrain({ seed: -1 }), /unsigned 32-bit/);
 assert.throws(() => generateTerrain({ width: 95 }), /dimensions/);
 assert.throws(() => generateTerrain({ kind: 'unknown' }), /Unknown terrain kind/);
 const field = generateTerrain({ seed: 0, width: 96, depth: 96 });
 assert.throws(() => [...terrainBlocks(field, { minZ: -1 })], /bounds/);
 assert.throws(() => [...terrainBlocks(field, { bottomY: field.counts.lo + 1 })], /bounds/);
 assert.throws(() => generateTerrain({ kind: 'karst', layout: { landforms: [{ type: 'unknown' }] } }), /Invalid landform/);
 assert.throws(() => generateTerrain({ layout: { water: { channels: [{ points: [[0.2, 0.2], [1, 1]], width: [0.04] }] } } }), /Invalid channel/);
});

const indexAt = (f, [x, z]) => Math.round(z * (f.depth - 1)) * f.width + Math.round(x * (f.width - 1));

test('a stream through high ground retains its source and deep channel while easing both banks',()=>{
 const options={seed:4612179,width:384,depth:256,waterY:64,layout:{
  baseHeight:-5,climate:'temperate',
  landforms:[{type:'plateau',center:[.27,.52],radius:[.32,.36],relief:39,rock:'sedimentary'}],
  water:{ocean:['east'],channels:[{points:[[.08,.54],[.25,.52],[.55,.50],[1,.52]],
   width:[.016,.016,.034,.071],depth:7}]},
 }};
 const legacy=generateTerrain({...options,terrainProfile:1}),field=generateTerrain(options);
 const crossSection=f=>{
  const center=indexAt(f,[.25,.52]);
  return Array.from({length:39},(_,i)=>f.ground[center+(i-19)*f.width]);
 };
 const maxStep=section=>Math.max(...section.slice(1).map((height,i)=>Math.abs(height-section[i])));
 assert.ok(maxStep(crossSection(legacy))>=6);
 assert.ok(maxStep(crossSection(field))<=3);
 assert.ok(Math.min(...crossSection(field))<=field.waterY-6);
 for(const point of field.layout.water.channels[0].points)assert.equal(field.wet[indexAt(field,point)],1);
 const turf=new Set(['grass_block','podzol'].map(n=>terrainMaterials.indexOf(n)));
 let grass=0;
 for(let z=1;z<field.depth-1;z++)for(let x=1;x<field.width-1;x++){
  const i=z*field.width+x;
  if(field.ground[i]<=field.waterY+5||field.slopes[i]<.43||!turf.has(field.surface[i]))continue;
  grass++;
  assert.ok([-field.width,field.width].some(row=>[-1,1].some(side=>
   [i+row,i+side,i+row+side].every(j=>turf.has(field.surface[j])))));
 }
 assert.ok(grass>50,'retain usable patches of turf on the slope');
});

test('detached island masses, wet distributaries and an enclosed volcanic crater use distinct geometry', () => {
 const size = { width: 320, depth: 224, seed: 29 };
 const islands = generateTerrain({ ...size, kind: 'archipelago' });
 const mainIslands = islands.layout.landforms.filter(f => f.type === 'island').slice(0, 4);
 for (const island of mainIslands) assert.ok(islands.ground[indexAt(islands, island.center)] > islands.waterY);
 assert.ok(islands.counts.wet > 0.45 * islands.width * islands.depth);
 const first = indexAt(islands, mainIslands[0].center);
 const visited = new Set([first]), shore = [first];
 for (let k = 0; k < shore.length; k++) {
  const i = shore[k], x = i % islands.width;
  const neighbors = [i - islands.width, i + islands.width];
  if (x > 0) neighbors.push(i - 1);
  if (x + 1 < islands.width) neighbors.push(i + 1);
  for (const next of neighbors) {
   if (next < 0 || next >= islands.ground.length || islands.ground[next] < islands.waterY || visited.has(next)) continue;
   visited.add(next);
   shore.push(next);
  }
 }
 assert.ok(mainIslands.slice(1).filter(island => !visited.has(indexAt(islands, island.center))).length >= 2);

 const delta = generateTerrain({ ...size, kind: 'delta' });
 for (const branch of delta.layout.water.channels) {
  for (const point of branch.points) assert.equal(delta.wet[indexAt(delta, point)], 1);
 }

 const volcano = generateTerrain({ ...size, kind: 'volcanic' });
 const cone = volcano.layout.landforms.find(f => f.type === 'volcano');
 const crater = volcano.ground[indexAt(volcano, cone.center)];
 const bearing = cone.bearing * Math.PI / 180;
 const solidRim = Array.from({ length: 8 }, (_, n) => {
  const angle = n * Math.PI / 4;
  const dx = Math.cos(angle) * cone.radius[0] * 0.31, dz = Math.sin(angle) * cone.radius[1] * 0.31;
  return [cone.center[0] + dx * Math.cos(bearing) - dz * Math.sin(bearing),
   cone.center[1] + dx * Math.sin(bearing) + dz * Math.cos(bearing)];
 }).filter(p => volcano.ground[indexAt(volcano, p)] > crater + 25);
 assert.ok(solidRim.length >= 7, 'cone must have a substantially enclosed crater');
 assert.ok(volcano.surface.includes(terrainMaterials.indexOf('basalt')));
});

test('explicit composition separates landform placement, local climate, water sources and geology', () => {
 const landforms = [
  { type: 'tower', center: [0.24, 0.48], radius: [0.14, 0.15], relief: 79, climate: 'tropical' },
  { type: 'plateau', center: [0.72, 0.4], radius: [0.19, 0.21], relief: 31, rock: 'volcanic' },
 ];
 const channels = [
  { points: [[0.49, 0], [0.52, 0.6], [0.52, 1]], width: [0.026, 0.042, 0.056], depth: 7 },
  { points: [[0.15, 0.80], [0.30, 0.86]], width: 0.024, source: false }
 ];
 const layout = { climate: 'arid', landforms, water: { channels, lakes: [{ center: [0.78, 0.74], radius: [0.09, 0.06], depth: 8 }] } };
 const f = generateTerrain({ seed: 46, width: 256, depth: 224, layout });
 assert.equal(f.kind, 'custom');
 assert.equal(f.wet[indexAt(f, [0.52, 0.6])], 1);
 assert.equal(f.wet[indexAt(f, [0.78, 0.74])], 1);
 const dryChannel = indexAt(f, [0.15, 0.80]);
 assert.ok(f.ground[dryChannel] < f.waterY);
 assert.equal(f.wet[dryChannel], 0, 'an isolated channel without a source must remain dry');
 assert.notEqual(f.biome[indexAt(f, landforms[0].center)], f.biome[indexAt(f, landforms[1].center)]);
 assert.notEqual(f.geology[indexAt(f, landforms[0].center)], f.geology[indexAt(f, landforms[1].center)]);
 assert.deepEqual(f.ground, generateTerrain({ seed: f.seed, width: f.width, depth: f.depth, layout: f.layout }).ground);
 const reordered = { ...f.layout, water: { ...f.layout.water, channels: [...f.layout.water.channels].reverse() } };
 assert.deepEqual(f.ground, generateTerrain({ seed: f.seed, width: f.width, depth: f.depth, layout: reordered }).ground);
});

test('mixed terrain changes its geometry and water system together across seeds', () => {
 const signatures = new Set(), combinations = new Set();
 for (let seed = 0; seed < 18; seed++) {
  const f = generateTerrain({ seed, width: 144, depth: 112, kind: 'mixed' });
  const { tags, water } = { tags: f.layout.landforms.map(l => l.type), water: f.layout.water };
  signatures.add(tags.join(','));
  combinations.add([water.ocean.length, water.channels.length, water.lakes.length].join(','));
  assert.ok(new Set(tags).size >= 2);
 }
 assert.ok(signatures.size >= 6);
 assert.ok(combinations.size >= 3);
 const oasis = generateTerrain({ seed: 29, width: 224, depth: 176, kind: 'mixed' });
 const grass = terrainMaterials.indexOf('grass_block'), sand = terrainMaterials.indexOf('sand');
 assert.ok(oasis.surface.some((material, i) => material === grass && oasis.lakeMargin[i] && !oasis.wet[i]));
 assert.ok(oasis.surface.some((material, i) => material === sand && oasis.dunes[i] && oasis.slopes[i] > 0.18));
});

test('arid lakes retain a low shore and shallow first ring between the water and dunes', () => {
 for (const [seed, width, depth] of [[29, 224, 176], [81, 128, 128], [29, 512, 384]]) {
  const field = generateTerrain({ seed, width, depth, kind: 'mixed' });
  const { waterY, lakeMargin, wet, ground, elevation } = field;
  const lake = field.layout.water.lakes[0];
  assert.ok(lake);
  assert.ok(waterY - ground[indexAt(field, lake.center)] >= 3, 'the center needs depth behind the shallows');
  const grass = terrainMaterials.indexOf('grass_block');
  let bankCells = 0, wetEdge = 0, shallowCells = 0, grassyBank = 0;
  for (let z = 1; z < depth - 1; z++) for (let x = 1; x < width - 1; x++) {
   const i = z * width + x;
   if (!lakeMargin[i]) continue;
   const neighbors = [i - 1, i + 1, i - width, i + width];
   if (!wet[i] && neighbors.some(j => wet[j])) {
    bankCells++;
    if (field.surface[i] === grass) grassyBank++;
    assert.ok(elevation[i] <= waterY + 0.65, 'lake edge must not run into a cut dune face');
   }
   if (wet[i] && neighbors.some(j => !wet[j])) {
    wetEdge++;
    if (waterY - ground[i] <= 1) shallowCells++;
   }
  }
  assert.ok(bankCells >= 24 && wetEdge >= 24);
  assert.ok(shallowCells >= wetEdge * 0.9, 'the perimeter should provide a continuous shallow approach');
  assert.equal(grassyBank, bankCells, 'exposed grass blocks should meet the waterline');
 }
});

test('a dune lake exports its mud bed, clay lining and grassy banks', () => {
 const f = generateTerrain({ seed: 29, width: 224, depth: 176, kind: 'mixed' });
 const [cx, cz] = f.layout.water.lakes[0].center.map((n, axis) => Math.round(n * ([f.width, f.depth][axis] - 1)));
 const window = { minX: cx - 23, minZ: cz - 23, maxX: cx + 23, maxZ: cz + 23, vegetation: false };
 const expected = new Map();
 let bottomColumns = 0, bankColumns = 0;
 for (let z = window.minZ; z <= window.maxZ; z++) for (let x = window.minX; x <= window.maxX; x++) {
  const i = z * f.width + x;
  const y = f.ground[i];
  if (f.wet[i]) {
   bottomColumns++;
   expected.set(`${x},${y},${z}`, 'minecraft:mud');
   for (let d = 1; d <= 3; d++) expected.set(`${x},${y - d},${z}`, 'minecraft:clay');
  } else if (f.highWet[i] && f.surface[i] === terrainMaterials.indexOf('grass_block')) {
   bankColumns++;
   expected.set(`${x},${y},${z}`, 'minecraft:grass_block');
   expected.set(`${x},${y - 1},${z}`, 'minecraft:dirt');
   for (let d = 2; d <= 4; d++) expected.set(`${x},${y - d},${z}`, 'minecraft:clay');
  }
 }
 assert.equal(bottomColumns, f.counts.wet);
 assert.ok(bankColumns >= 24);
 for (const block of terrainBlocks(f, window)) {
  const key = `${block.x},${block.y},${block.z}`;
  if (!expected.has(key)) continue;
  assert.equal(block.state, expected.get(key));
  expected.delete(key);
 }
 assert.equal(expected.size, 0);
});

test('dune crests keep usable slip faces on a compact map', () => {
 const f = generateTerrain({ seed: 29, width: 224, depth: 176, kind: 'dunes' });
 const slopes = [];
 for (let z = 1; z < f.depth - 1; z++) for (let x = 1; x < f.width - 1; x++) {
  const i = z * f.width + x;
  if ([i, i - 1, i + 1, i - f.width, i + f.width].every(j => f.dunes[j])) slopes.push(f.slopes[i]);
 }
 slopes.sort((a, b) => a - b);
 assert.ok(slopes.length > 1000);
 assert.ok(slopes[Math.floor(slopes.length * 0.95)] < 0.56);
 assert.ok(slopes[Math.floor(slopes.length * 0.75)] > 0.16, 'retain visible dune relief');
});
