# AI 地形生成规则

## 输入与生成顺序

### 从草图提高方块分辨率

1. 以草图宽 W、深 D 为基准。面积连续翻倍两次后，保持长宽比取宽 2W、深 2D。将脊线、谷线、岸线和构图锚点映射到新坐标，在每个新方块位置重新采样连续曲面。直接复制旧方块会把原有台阶一并放粗。
2. 沿脊线和坡向布置方块。追踪同一条坡肩穿过连续剖面时的位置、宽度和坡度，让相邻剖面逐步过渡。岩坎可以陡折，折线应沿岩层延续。已指定的净空、水位和世界高度约束单独保留。
3. 树木尺寸翻倍时，以同类成年树为基准，将树高、冠幅和主枝延伸长度按两倍布置。按新冠幅安排树距，并把新增方块用在树根展开、树干收分、枝条转向和树冠空隙上。
4. 山体层次翻倍时，先数代表剖面中能辨认的地貌转折。例如原有主脊、坡面、坡脚三层，可细化为主脊、支脊、坡肩、冲沟侧坡、崖脚堆积坡和山前缓地六层。新增层次沿各自的走向延伸、汇合或逐渐消失，避免绕整座山堆等宽台阶。

每个独立显隐的区域声明 `planId`、世界坐标范围、基准标高、保留区、改造区和交界约束。先读取现状高度与实际方块。缺失区块标记为 `unknown`，等待数据齐备再计算该处。只有明确要求从空世界造景时，才按指定边界生成完整地层和地表。

为地形配置 `landform`、主脊与支脊、谷线、汇水点及出水口。为施工配置建筑台地标高、入口净空、道路坡度、需要保留的坐标和目标版本方块状态。坡度用升高格数除以水平距离格数表示。

```text
地势骨架 = 摆放(主脊, 支脊, 峰顶, 谷底, 山脚, 衔接边界)
基础高度 = 求高度(地势骨架, 场地边界, 保留区)
水系 = 依谷线求源头至出水口的剖面，标记潭、浅滩与落水点
接驳 = 依地势预排入口、道路与台地，再协调切填土和排水
地表 = 依坡度、侵蚀、湿度和地层分配岩石、土壤、岸滩
植被 = 依生境、冠幅和通路净空生成群落
按实际坐标检查剖面、水系拓扑、保护边界和玩家通路，输出方块改动
```

## 地形类型决定骨架

| 地形类型 | 生成条件和剖面 |
| --- | --- |
| 石林、峡谷 | 先定谷宽和出入口，再布置高低错开的山脊和峰丛。峰柱从相连基底抬升，按不同方向收分；较陡段露岩，较缓坡脚有崩积、土壤和植被。对崖壁开槽时先确认槽口连到谷底或落水点。只有需要洞口、岩拱或悬崖挑出时才增加三维实体形状，同时保留连续岩体。 |
| 层状岩台、山麓 | 用共享的地层次序贯穿相邻坡体，让岩台沿走向连续，地层厚度随地势缓变。台边按侵蚀方向形成凸角和沟口。坡脚用碎石、土坡或冲积扇接谷地，沿山脚检查直立切边。 |
| 森林山谷、湖盆 | 先有完整盆地和出水位置，再确定湖面标高和岸线；干地到深水依次生成岸坡、浅滩和盆底。谷底保留林隙和水岸动线；密林沿坡面和土层成组，山脊和湿岸按可生长空间变化。 |
| 海岸与岛屿 | 先定主陆脊、岬角和海湾，再塑造潮间浅滩与深水坡。沙岸优先分布在缓坡和背浪湾，陡岬用裸岩和零散砾滩。过水通道留出连续水深，海湾内从潮滩过渡到植被。 |
| 高山与雪线 | 由同一主脊分出侧脊、坡面和沟谷。高处按地表坡度及背风积雪条件分配裸岩和积雪。雪线以下用碎石带、疏林和林线接谷地，高陡岩壁保留露岩。 |

噪声只用于打破同一坡面上的重复轮廓和局部质感。先锁定脊谷、水面、路面、门槛和关键标高，再扰动非约束列。缓坡保留成片材质，地层沿同一构造连续，裸岩和土壤变化沿坡向、沟蚀或湿度展开。禁止逐格随机替换材质制造精细感。

## 山脊、河道与地表的生成步骤

地表最高实心格记为 `groundY`，顶层水格记为 `waterY`。同一湿列从 `groundY + 1` 写水至 `waterY`。若检查的是实际表面而非方块格位，先统一换算为表面标高。

### 让山脊决定山的形状

- **一排山峰像锯齿时**，先画一条连续主脊，沿线布置主峰、较低的肩峰和较宽的鞍部。山脊控制点各带 `{x,z,y,leftWidth,rightWidth}`。左坡和右坡分别用不同坡宽与衰减曲线，支脊从主脊的高处出发，向坡脚逐级降低、变宽、消失。用相邻脊线之间留出的低带作为谷地。
- **地形大到需要分尺度时**，先每 4–8 格采一个控制点，按主脊和汇水谷雕出大落差。回到逐格分辨率时，插值叠回的是这次改动的高程差。局部横向扰动限在亚谷和沟岸，固定湖口、河口、山脊锚点。最后沿已有谷线添加支沟，坡肩再加 1–3 格的岩角。水系的分段标高在连续高程中确定，最后统一取整。
- **山体像一堆圆包时**，保留一侧连续陡坡，另一侧做长缓坡。横断面可设为「脊顶 Y=148 → 峭壁脚 Y=103 → 坡脚 Y=75」，陡面在行进方向上斜切过去。主脊宽度在数十格尺度变化，宽 5–12 格的侧沟从坡肩切入，裂隙与石块集中到裸岩面和沟口。
- **岩石需要有走向时**，按共用层位选材。给相邻山体统一一个层面函数，如 `layer = floor((y - 0.16*x + 0.08*z) / 7)`。整段层面保持主石材，在层间接缝断续嵌入次石材。碎石集中到陡崖下方，并沿坡脚逐渐变细和变稀。
- **石拱、岩棚和地洞用三维占据表示**。先生成完整山体，再沿一段曲线减去椭圆截面的贯通洞。拱两头留在山体内，洞顶的宽、高和顶部岩厚分别设参数。只调整曲线附近的三维体素，地表高程仍用于旁边的山坡和土层。给洞口外侧留碎岩，拱顶使用连续岩层。

### 沿水路雕出河床、岸线和瀑布

- **由一张有方向的河网控制地形**。河段记录上游点、汇流点、出水口，以及沿程的床高、水高、半宽和两侧岸坡。明渠水高向下游持平或降低，窄谷段的压缩和瀑布段的落差由控制点指定。支流进入主河之前先将末端并到主河对应水位，汇合处挖出连续河槽。
- **每个弯使用同一条中心线派生流水和两岸**。顺流确定左右侧，按中心线弯向识别内岸和外岸。外侧用较窄的上升带并加深槽线，内侧用较宽的浅水带接到滩面。沿程混合两侧坡宽，弯向翻转时让深槽缓慢过渡到另一侧。浅滩可在河弯内侧断续出现，深槽保持连通。
- **想做两级瀑布时**，按「源溪 → 第一崖唇 → 折水台与承瀑潭 → 第二崖唇 → 下级潭 → 外流缺口」分别定高。例：水面 Y=112 的源溪收进 3–5 格宽的崖口，落至 Y=95 的承瀑潭。潭底挖至 Y=91，岩台向下游再延伸一段，第二崖口放在偏离第一瀑中心数格的位置。崖唇的实心承水面做到源水下一格，水幕沿临空面生成，保留落水背后的凹岩与潭边湿岩。两级分别限定汇水范围，普通河段与瀑布的流体方块分开生成。
- **湖先找最低溢流口**。显式给出湖盆、水位和出水口。在低于目标水位的格子中，仅从湖盆内的水种子沿四邻格扩张；把已指定的泄水边界交给下游河段。低于目标水位但和湖不连通的洼地保持干地或单独设为池。岸边从浅滩、岸坎、湿土到较干的坡，按距水面和坡度渐变。
- **海岸分段生长**。先从真实的外海入口沿低于海面且连通的格子填水。沿岸分别指定岬角、海蚀崖、海滩和河口，陆侧对海滩使用随沿岸位置变化的缓坡上限，海侧按距岸深度做陆架过渡。小尺度扰动只在靠近海面的窄带内运行。这样可以让突出的硬岩岬角、宽缓的冲积滩和河口沙洲共存。海滩与崖脚之间的过渡以沿岸距离混合，沙带离开海滩后逐渐减薄。
- **自动找支沟时**，用浮点高程先解排水，再取整出方块。从已知出水口按最低候选向内遍历，得到每格的排水标高与一条通向出口的路径。在真实地面更低的洼地，把排水标高用于分析潜在水位，需要保留的湖盆仍用自己的水位和出水口生成。由上游向下游累加雨量或贡献格数。用 `log1p(汇流量)` 压缩大河与支沟的数量差，再用实际坡降控制挖深。每轮切降最多消耗当前落差的一半，避免挖出倒坡。

### 把侵蚀和植被放在对的位置

- **松石下移与水切沟分开做**。水蚀沿汇流线压低谷底。崩落则先用 `高格 - 低格 - 距离 × 稳定坡率` 算超额高度，一轮内从高格扣除并向低格添加同量材料，统一应用后再开始下一轮。硬崖、悬挑和已有挡墙由保护范围约束。把本轮净堆积保留为独立数据，优先在其上铺碎石。河口需要冲积扇时，在谷口宽度突然放大且坡降减小的位置将沉积带向两边展开，下游保留连续槽线。
- **表面用地形角色选材**。垂直大面露出岩层，浅滩放砂或砾，低速回水区留细泥，草覆盖在坡缓且高于水线的地方。用位置连续的噪声改变交界宽度，使草和石有约 2–5 格的互相侵入。把小花、蕨与苔分配给前景、岩缝和林缘等局部场景。
- **林带用生境、视廊和间距控制**。先按坡度、湿度、土层和朝向排出可扎根区域，再标出主路、观景窗口、洪泛浅滩。谷底布宽冠和幼树，坡肩以窄冠针叶为主，崖顶的树只在岩缝与有土的小台地定点生成。成树群在树高、冠偏移、枝向上作同类变化，林缘用较矮的树和灌木收边。树位置取自世界坐标的确定性随机值，树冠从树干或枝条生长。
- **道路和建筑台地先占位**。沿已有等高线放道路中心线，地形只在前后路段确需衔接时抬高或挖低。用同一条道路剖面派生路宽、横坡和排水侧。建筑台地后缘接山、前缘接院与踏步。罩住台地、路径和取景线的范围参与生成，使雕坡、铺土和种树共同避开。

### 水与道路的接驳约束

- 支流与主河在汇流点使用同一水面标高，逐列核对水深及实际水方块连通性。瀑布的各级跌水须连接上游槽口和下游接水位置。水草及其他含水植物只能在实际水体和合法支撑处生成。

- 临崖平台按垂直崖线的剖面确定岩面、梁底和支脚。能落柱时让外梁接落地柱，临岩梁接岩盘，并标出斜撑两端。不能落柱时限制悬挑长度并验证内侧承托带。山城街道的转弯留平台，每户按实际门槛独立接入主路，挡土边留排水口。

## 可直接执行的标高检查

以下函数的 `route` 和 `profile` 由实际方块数据提取。`route` 按路径从入口顺序取样，普通坡道按坡度校验，台阶段将预期踏步落差写入对应终点的 `stepRise`。真实楼梯、半砖和水流用其实际形状计算顶高及连通性。

```js
function blendHeight(original, target, distance, transitionWidth) {
  if (distance < 0 || transitionWidth <= 0) throw new Error('无效过渡距离')
  const t = Math.min(1, distance / transitionWidth)
  const weight = t * t * (3 - 2 * t)
  return Math.round(target + (original - target) * weight)
}

function gradeIssues(route, maxGrade) {
  return route.slice(1).flatMap((point, i) => {
    const previous = route[i]
    const run = Math.hypot(point.x - previous.x, point.z - previous.z)
    const rise = point.top - previous.top
    if (!Number.isFinite(run) || !Number.isFinite(rise) || run === 0) return [i + 1]
    const allowed = point.stepRise === undefined
      ? Math.abs(rise) <= maxGrade * run
      : rise === point.stepRise
    return allowed ? [] : [i + 1]
  })
}

function waterProfileIssues(profile) {
  return profile.flatMap((point, i) => {
    const dry = !Number.isFinite(point.bed) || !Number.isFinite(point.surface) || point.bed >= point.surface
    const uphill = i > 0 && point.surface > profile[i - 1].surface
    return dry || uphill ? [i] : []
  })
}
```

`blendHeight` 从目标平台边缘向外采样，过渡宽度以外保留原标高。量化后还须沿实际坡面重查突变，空间不足时调整平台或按明确的挡墙构造接地。`gradeIssues` 只覆盖沿线标高，净空和方块碰撞另验。`waterProfileIssues` 检查顺流标高和水深，连通性另用实际水方块的面相邻关系检查，瀑布段必须连到上下游两个水体。

## 四、排水、切沟和崖脚堆积的生成代码

这段代码可独立运行。输入是连续地表高度数组，按 `z * width + x` 排列。显式传入能排水的出口、外海的进水种子、可搬动的土层下界，以及需要保留的格子。海面与内湖可用同一个填水函数分别生成。示例使用四邻接安排方块水道；大区可以先按更细的方向分析水路，再把斜向段补成四邻接后生成。

```js
function gridNeighbours(width, depth) {
  return function* (i) {
    const x = i % width, z = Math.floor(i / width);
    if (x > 0) yield i - 1;
    if (x + 1 < width) yield i + 1;
    if (z > 0) yield i - width;
    if (z + 1 < depth) yield i + width;
  };
}

function floodConnectedWater(ground, width, depth, waterY, seeds) {
  const neighbours = gridNeighbours(width, depth);
  const wet = new Uint8Array(ground.length);
  const queue = [];
  function visit(i) {
    if (i < 0 || i >= ground.length || wet[i] || ground[i] >= waterY) return;
    wet[i] = 1;
    queue.push(i);
  }
  for (const i of seeds) visit(i);
  for (let k = 0; k < queue.length; k++) {
    for (const j of neighbours(queue[k])) visit(j);
  }
  return wet;
}

function resolveDrainage(ground, width, depth, outlets, rain) {
  const neighbours = gridNeighbours(width, depth);
  const level = new Float64Array(ground.length).fill(Infinity);
  const down = new Int32Array(ground.length).fill(-1);
  const order = [];
  const heap = [];
  const first = (a, b) => level[a] < level[b] || (level[a] === level[b] && a < b);

  function push(i) {
    let slot = heap.length;
    heap.push(i);
    while (slot > 0) {
      const parent = (slot - 1) >> 1;
      if (!first(i, heap[parent])) break;
      heap[slot] = heap[parent];
      slot = parent;
    }
    heap[slot] = i;
  }

  function pop() {
    const result = heap[0], last = heap.pop();
    if (!heap.length) return result;
    let slot = 0;
    while (slot * 2 + 1 < heap.length) {
      let child = slot * 2 + 1;
      if (child + 1 < heap.length && first(heap[child + 1], heap[child])) child++;
      if (!first(heap[child], last)) break;
      heap[slot] = heap[child];
      slot = child;
    }
    heap[slot] = last;
    return result;
  }

  if (!outlets.length) throw new Error("至少指定一个出水口");
  for (const i of new Set(outlets)) {
    if (!Number.isInteger(i) || i < 0 || i >= ground.length) throw new Error("出水口超出地形");
    level[i] = ground[i];
    push(i);
  }
  while (heap.length) {
    const i = pop();
    order.push(i);
    for (const j of neighbours(i)) {
      if (level[j] !== Infinity) continue;
      level[j] = Math.max(ground[j], level[i]);
      down[j] = i;
      push(j);
    }
  }

  // 有坡度时取最陡的相邻格，平坦带保留向出口搜索得到的路径。
  for (const i of order) {
    if (down[i] === -1) continue;
    for (const j of neighbours(i)) {
      if (level[j] < level[down[i]]) down[i] = j;
    }
  }
  const flow = Float64Array.from(ground, (_, i) => rain?.[i] ?? 1);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    if (down[i] >= 0) flow[down[i]] += flow[i];
  }
  return { level, down, flow };
}

function cutGullies(ground, drainage, { rockFloor, locked, strength = 0.32 }) {
  return Float64Array.from(ground, (y, i) => {
    const j = drainage.down[i];
    if (j < 0 || locked[i] || drainage.level[i] > y) return y;
    const fall = Math.max(0, y - ground[j]);
    const cut = Math.log1p(drainage.flow[i] / 8) * Math.sqrt(fall) * strength;
    return y - Math.min(cut, fall * 0.5, Math.max(0, y - rockFloor[i]));
  });
}

function moveScree(ground, width, depth, { rockFloor, locked, stableSlope = 0.9, rate = 0.35 }) {
  const neighbours = gridNeighbours(width, depth);
  const delta = new Float64Array(ground.length);
  for (let i = 0; i < ground.length; i++) {
    if (locked[i]) continue;
    const lower = [...neighbours(i)]
      .filter(j => !locked[j] && ground[i] - ground[j] > stableSlope);
    if (!lower.length) continue;
    const excess = lower.map(j => ground[i] - ground[j] - stableSlope);
    const total = excess.reduce((sum, amount) => sum + amount, 0);
    const moved = Math.min(total * rate / 4, Math.max(0, ground[i] - rockFloor[i]));
    delta[i] -= moved;
    lower.forEach((j, k) => { delta[j] += moved * excess[k] / total; });
  }
  return {
    height: Float64Array.from(ground, (y, i) => y + delta[i]),
    deposit: Float64Array.from(delta, change => Math.max(0, change))
  };
}

const width = 9, depth = 7;
const ground = Float64Array.from({ length: width * depth }, (_, i) => {
  const x = i % width, z = Math.floor(i / width);
  return 61 + 0.9 * z + 1.8 * Math.abs(x - 4);
});
const pit = 3 * width + 1;
ground[pit] = 60;
const rockFloor = Float64Array.from(ground, y => y - 2);
const locked = new Uint8Array(ground.length);
locked[4] = 1;
const drainage = resolveDrainage(ground, width, depth, [4]);
const ocean = floodConnectedWater(ground, width, depth, 63, [4]);
const carved = cutGullies(ground, drainage, { rockFloor, locked });
const shaped = moveScree(carved, width, depth, { rockFloor, locked });
const surface = Array.from(shaped.height, (y, i) => ({
  x: i % width, z: Math.floor(i / width), groundY: Math.round(y),
  waterY: ocean[i] ? 63 : null,
  cover: shaped.deposit[i] >= 0.35 ? "minecraft:gravel" : "minecraft:stone"
}));
```

实际生成时令每轮侵蚀读取上一轮完成的高程，随后重解排水。海水和湖水的连通范围根据最终高程重新计算。有设计要求的静水盆地可以先锁定坝体、岸线控制点和溢流口。示例锁定出水口，保留分析前的海域作为局部形状约束；用于长海岸时，先限定可改区域，再按最终地表生成海、湖和无水洼地三类坐标。

## 五、河谷和林带的方块生成代码

示例生成一段带两条山脊、蛇形水道、深槽、内岸浅滩和林带的河谷。河面为统一标高，适用于湖汊或缓流河段。代码还提供单独的岩拱掏空函数。悬瀑和有落差的河段使用上文分段办法。此代码只用原版方块，直接返回坐标与方块状态。

```js
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = t => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};

function hash(x, z, seed) {
  let n = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z, size, seed) {
  const a = Math.floor(x / size), b = Math.floor(z / size);
  const u = smooth(x / size - a), v = smooth(z / size - b);
  return mix(
    mix(hash(a, b, seed), hash(a + 1, b, seed), u),
    mix(hash(a, b + 1, seed), hash(a + 1, b + 1, seed), u),
    v
  );
}

function riverCenter(x) {
  return 9 * Math.sin(x / 22) + 3 * Math.sin(x / 43);
}

function valleyColumn(x, z) {
  const waterY = 63;
  const center = riverCenter(x);
  const direction = (riverCenter(x + 1) - riverCenter(x - 1)) / 2;
  const bend = riverCenter(x + 1) - 2 * center + riverCenter(x - 1);
  const offset = (z - center) / Math.hypot(1, direction);
  const side = Math.sign(offset);
  const distance = Math.abs(offset);
  const inner = clamp(0.5 + side * bend * 30, 0, 1);
  const wetWidth = mix(5, 9, inner) + 1.5 * noise(x, 0, 23, 23);
  const bankWidth = mix(4, 13, inner);
  const shoalWidth = 0.16 * inner;

  const ridgeZ = side < 0 ? -29 - 5 * Math.sin(x / 25)
    : 31 + 7 * Math.sin(x / 29);
  const ridgeHeight = side < 0
    ? 37 + 12 * Math.cos((x - 26) / 20)
    : 24 + 9 * Math.cos((x - 87) / 23);
  const ridgeDistance = Math.abs(z - ridgeZ);
  const ridgeWidth = Math.abs(z) > Math.abs(ridgeZ) ? 24 : 18;
  const ridge = ridgeHeight * (1 - smooth(ridgeDistance / ridgeWidth));
  const relief = (noise(x, z, 13, 103) - 0.5) * 4
    + (noise(x, z, 4, 117) - 0.5) * 1.8;
  const dryGround = 69 + ridge + relief;
  if (distance < wetWidth) {
    const fraction = distance / wetWidth;
    const depth = 1 + mix(5, 3, inner)
      * (1 - smooth((fraction - 0.16) / (0.84 - shoalWidth)));
    return { groundY: waterY - Math.round(depth), waterY, distance, wetWidth, inner };
  }
  const groundY = Math.round(mix(waterY, dryGround, smooth((distance - wetWidth) / bankWidth)));
  return { groundY, waterY: null, distance, wetWidth, inner };
}

function slopeAt(x, z) {
  const dx = valleyColumn(x + 2, z).groundY - valleyColumn(x - 2, z).groundY;
  const dz = valleyColumn(x, z + 2).groundY - valleyColumn(x, z - 2).groundY;
  return Math.hypot(dx, dz) / 4;
}

function terrainCover(x, z, cell) {
  const texture = noise(x, z, 6, 13);
  if (cell.waterY !== null) {
    if (cell.waterY - cell.groundY <= 2) return cell.inner > 0.55 ? "sand" : "gravel";
    return texture > 0.57 ? "clay" : "gravel";
  }
  if (slopeAt(x, z) > 0.9 + texture * 0.35) return texture > 0.5 ? "andesite" : "stone";
  if (cell.distance - cell.wetWidth < 2 + texture * 2) return cell.inner > 0.5 ? "sand" : "gravel";
  return "grass_block";
}

function treeCandidate(x, z) {
  const cell = valleyColumn(x, z);
  const grove = noise(x, z, 21, 173);
  if (terrainCover(x, z, cell) !== "grass_block" || slopeAt(x, z) > 0.62) return false;
  if (cell.distance - cell.wetWidth < 4 || grove < 0.37) return false;
  return hash(x, z, 291) < grove * 0.10;
}

function treeRoot(x, z) {
  if (!treeCandidate(x, z)) return false;
  const priority = hash(x, z, 317);
  for (let dz = -7; dz <= 7; dz++) {
    for (let dx = -7; dx <= 7; dx++) {
      if (!dx && !dz) continue;
      const other = hash(x + dx, z + dz, 317);
      const wins = other > priority || (other === priority && (dz < 0 || (!dz && dx < 0)));
      if (wins && treeCandidate(x + dx, z + dz)) return false;
    }
  }
  return true;
}

function* treeVoxels(x, z) {
  const base = valleyColumn(x, z).groundY + 1;
  const height = 5 + Math.floor(hash(x, z, 79) * 5);
  const spruce = base > 82;
  const wood = spruce ? "spruce" : "oak";
  for (let y = base; y < base + height; y++) {
    yield { x, y, z, state: wood + "_log[axis=y]" };
  }
  // 高地针叶冠向上收窄，低地阔叶冠从树干向四周展开。
  const radii = spruce ? [2, 2, 1, 1, 0] : [1, 2, 3, 2, 1];
  for (const [layer, radius] of radii.entries()) {
    const y = base + height - 3 + layer;
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (!dx && !dz && y < base + height) continue;
        if (dx * dx + dz * dz > radius * radius + 1) continue;
        if (y <= valleyColumn(x + dx, z + dz).groundY) continue;
        yield {
          x: x + dx, y, z: z + dz,
          state: wood + "_leaves[distance=7,persistent=true,waterlogged=false]"
        };
      }
    }
  }
}

function* generateValley({ x0, x1, z0, z1, bottomY }) {
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const cell = valleyColumn(x, z);
      const surface = terrainCover(x, z, cell);
      const soil = surface === "grass_block" ? "dirt" : surface;
      for (let y = bottomY; y <= cell.groundY; y++) {
        const stratum = Math.floor((y - 0.16 * x + 0.08 * z) / 7);
        const rock = ((stratum % 4) + 4) % 4 === 1 ? "andesite" : "stone";
        const state = y === cell.groundY ? surface : y >= cell.groundY - 2 ? soil : rock;
        yield { x, y, z, state: "minecraft:" + state };
      }
      if (cell.waterY === null) continue;
      for (let y = Math.max(bottomY, cell.groundY + 1); y <= cell.waterY; y++) {
        yield { x, y, z, state: "minecraft:water[level=0]" };
      }
    }
  }
  // 从邻域寻找树根，再按当前范围裁剪树冠，使分块与整片生成相同。
  for (let z = z0 - 3; z <= z1 + 3; z++) {
    for (let x = x0 - 3; x <= x1 + 3; x++) {
      if (!treeRoot(x, z)) continue;
      for (const block of treeVoxels(x, z)) {
        if (block.x < x0 || block.x > x1 || block.z < z0 || block.z > z1 || block.y < bottomY) continue;
        yield { ...block, state: "minecraft:" + block.state };
      }
    }
  }
}

// 从山体中减去 Z 方向贯通、轴线略有偏移的椭圆洞。
function archSolid(x, y, z, surfaceY, { cx, cy, cz, rx, ry, length }) {
  if (y > surfaceY) return false;
  const along = (z - cz) / length;
  if (Math.abs(along) > 1) return true;
  const lean = cx + 2 * along;
  const width = rx * (0.74 + 0.26 * Math.abs(along));
  const tube = ((x - lean) / width) ** 2 + ((y - cy) / ry) ** 2;
  return tube > 1;
}

const example = [...generateValley({ x0: 0, x1: 127, z0: -40, z1: 40, bottomY: 52 })];
```

## 六、生成层状崖壁、沙丘、雪地与洞穴

### 层状悬崖

1. 沿崖线定义基准面，将横穿岩层的局部坐标设为 `y - baseY - x*dipX - z*dipZ`。相连的崖面共用倾角、走向和层序。断层两侧可以各用一个标高偏移，再在断口处露出错开的岩层。
2. 每层同时指定厚度、石材和可退蚀深度。耐蚀层留成檐状凸缘，软层在层内中段向后退，退深到上下层界逐渐归零。示例厚层 7 格、软层 4 格，退深分别从 0.3 格和 2.6 格起步。沿崖线用连续的暴露权重控制退蚀，沟口附近露出深槽，背风翼部保留宽平台。
3. 沿每个软层凹口向下投影崩落方向，将碎石留在能承接它的岩台或坡脚。强度随离崖距离递减。在可步行路线上，先满足净空和承托，再裁掉穿入道路的岩台与崩积。

### 风成沙丘

1. 用风向旋转世界坐标。顺风坐标决定脊的间距，横风坐标只缓慢改变脊线的位置和高度。把一条脊的最高点放在距迎风坡起点约七成的位置，留下长迎风面和短背风面。连续几条脊用同一风向，但让其中一两条在缺沙处逐渐消失。
2. 分出可搬动的沙与下方基底。以涌入沙量、裸岩遮挡和湿地范围决定沙层厚度。岩背下风侧可留短沙舌，低洼湿地采用较紧实的滩面。顺风剖面上，背风面的高差由它的宽度和最大坡率共同限制。落成方块时，使用完整基底承托砂层。
3. 先生成数十格尺度的脊和间岔，再加间距较小的表面纹理。脊线的坡向、沙色交界和障碍后方堆积应顺着同一个风场变化。低于一格的细纹可以合并进成片材质过渡。

### 按坡向积雪

按原地表计算坡度和朝阳程度，平地的朝阳偏置记为零。背阴坡的局部雪线降低，向阳坡升高。越过局部雪线后分一段缓坡逐渐增加雪厚。陡壁达到滑落阈值时露岩，落雪在下方能承接它的缓台、侧沟或岩凹形成雪舌。雪厚统一表示成八分之一格，满八份写一格整雪，最上一层写剩余厚度。积雪在实际可承托且可用的方块位置生成，陆路、受保护构件和水面由调用方提供排除范围。

### 让洞穴有可控的剖面

沿洞轴按弧长分别插值洞底、洞顶和半宽。洞底跟随玩家行走的坡度，洞顶从覆岩厚度推导，壁脚与洞肩各自设置圆角。自然洞的主通道可从口部约 3–5 格净宽、3–5 格净高起步，再在宽室抬高洞顶。非洞口处以 `groundY - minCover` 限制最高可挖格；设计为开口的地段才允许露天。先确定设计水位和可淹没的洞段，水从独立种子沿实际洞腔连通填充。

### 将真实高程缩放为方块地形

将输入平面统一为米制网格，声明水平每格米数和独立的垂直夸张倍数。用海面、谷底等标高锚点映射世界 Y。连续高程可以双线性插值，土地类别、已知范围和保护范围用类别采样。包含缺测的插值邻域返回未知，保留到生成边界处理。保留浮点高程用于坡度、岸线和积雪厚度计算，定好水路和平台后再量化到方块格。

地表体积的执行顺序为「高程转换 → 地貌塑形 → 洞腔扣除 → 连通水体 → 固体表层 → 可承托处积雪」。以下代码可独立运行，分别生成崖壁占据、沙丘高度、雪层状态与洞腔剖面。

```js
const limit = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth01 = value => {
  const t = limit(value, 0, 1);
  return t * t * (3 - 2 * t);
};

const strata = {
  baseY: 72, dipX: 0.08, dipZ: -0.12,
  beds: [
    { thickness: 7, erode: 0.3, state: "minecraft:stone" },
    { thickness: 4, erode: 2.6, state: "minecraft:tuff" },
    { thickness: 3, erode: 0.6, state: "minecraft:andesite" }
  ]
};

// distanceToWall 沿崖壁法向计算，原岩体内部为负值。
function cliffVoxel(x, y, z, distanceToWall, exposure, { baseY, dipX, dipZ, beds }) {
  const period = beds.reduce((sum, bed) => sum + bed.thickness, 0);
  const offset = y - baseY - x * dipX - z * dipZ;
  let position = ((offset % period) + period) % period;
  for (const bed of beds) {
    if (position < bed.thickness) {
      const retreat = bed.erode * limit(exposure, 0, 1)
        * Math.sin(Math.PI * position / bed.thickness) ** 2;
      return distanceToWall <= -retreat ? bed.state : "minecraft:air";
    }
    position -= bed.thickness;
  }
}

// 风从上风向吹向下风向，风角 0 指向 X 正向。
function duneRise(x, z, { wind, wavelength = 30, height = 5, supply = 1, leeSlope = 0.68 }) {
  const c = Math.cos(wind), s = Math.sin(wind);
  const u = x * c + z * s, v = -x * s + z * c;
  const crestDrift = 3.5 * Math.sin(v / 24) + 1.2 * Math.sin(v / 9);
  const phase = (u + crestDrift) / wavelength;
  const t = phase - Math.floor(phase);
  const crest = 0.72;
  const profile = t <= crest ? (t / crest) ** 1.75 : ((1 - t) / (1 - crest)) ** 1.25;
  const usableHeight = Math.min(height * limit(supply, 0, 1), leeSlope * wavelength * (1 - crest) / 1.25);
  return usableHeight * profile;
}

// gx、gz 为单位水平距离的高差。sunX、sunZ 是归一化的朝阳水平向量。
function snowEighths({ groundY, gx, gz, sunX, sunZ, lineY, sheltered = 0, allowed = true }) {
  if (!allowed) return 0;
  const slope = Math.hypot(gx, gz);
  const facingSun = (-gx * sunX - gz * sunZ) / Math.hypot(1, slope);
  const localLine = lineY + 8 * facingSun - 4 * limit(sheltered, 0, 1);
  const accumulation = smooth01((groundY - localLine) / 12);
  const retention = 1 - smooth01((slope - 0.45) / 0.48);
  return Math.round(18 * accumulation * retention);
}

function* snowVoxels(x, groundY, z, eighths) {
  const full = Math.floor(eighths / 8), remaining = eighths % 8;
  for (let k = 0; k < full; k++) {
    yield { x, y: groundY + 1 + k, z, state: "minecraft:snow_block" };
  }
  if (remaining) {
    yield { x, y: groundY + 1 + full, z, state: `minecraft:snow[layers=${remaining}]` };
  }
}

// floorY 是保留的洞底实心格，ceilingY 是设计中最高一格空气。
function caveInterval({ lateral, halfWidth, floorY, ceilingY, groundY, cover = 4, radius = 2, entrance = false }) {
  const distance = Math.abs(lateral);
  if (distance >= halfWidth) return null;
  const rounding = limit(radius, 0, halfWidth);
  const q = rounding ? limit((distance - halfWidth + rounding) / rounding, 0, 1) : 0;
  const edge = rounding * (1 - Math.sqrt(1 - q * q));
  const firstAirY = Math.floor(floorY + edge) + 1;
  const roofLimit = entrance ? groundY : groundY - cover;
  const lastAirY = Math.min(roofLimit, Math.floor(ceilingY - edge));
  return firstAirY <= lastAirY ? { firstAirY, lastAirY } : null;
}

// readHeight(i, j) 返回米制高程，缺测时返回 null。
function mapElevation(sourceX, sourceZ, readHeight, { referenceMetres, worldY, metresPerBlock, verticalScale }) {
  const x = Math.floor(sourceX), z = Math.floor(sourceZ);
  const u = sourceX - x, v = sourceZ - z;
  const points = [
    [x, z, (1 - u) * (1 - v)], [x + 1, z, u * (1 - v)],
    [x, z + 1, (1 - u) * v], [x + 1, z + 1, u * v]
  ];
  let metres = 0;
  for (const [i, j, weight] of points) {
    if (!weight) continue;
    const value = readHeight(i, j);
    if (!Number.isFinite(value)) return null;
    metres += value * weight;
  }
  return worldY + (metres - referenceMetres) * verticalScale / metresPerBlock;
}
```

## 先排玩家视线、道路纵断面和改造边界

### 用行走顺序安排地貌主次

1. 为入口、第一个转弯、主要过水点和停留点设玩家眼位。用目标的实际可识别部位指定视线终点，例如瀑布的出水唇、楼的檐角或桥的桥面。步行眼位按实际站立面再加约 1.6 格，水面取景用船上的高度。
2. 按「近处有遮有露、中景看清主景、远景保留轮廓」放山脚和林丛。从入口用侧向山肩或树丛框景，在转弯后向主景打开横向视野。让最近的峰低于主峰或偏出轴线；瀑布需要同时露出上口与接水潭时，分别设两条视线。局部用岩角和植被做近景，远山保持较大的连续面。
3. 把每条视线转成一条融合有宽度的净空走廊。先调整预定树冠、独立落石和新填土，必要时才降坡。原有保护地形或地标穿过视线时，改变机位、路线或主景的显露角度。走廊边外用短距离衰减混合降低量，保留侧边山脚和自然林缘。主景前的低矮植物可照常生成。

### 从门槛和桥面反求山道

1. 沿候选路线按水平弧长取样。先固定门槛、桥头和主要平台的**实际站立面**。任选一个固定点，在距它 `d` 格的站点，路面只能落在 `锚点标高 ± 最大坡度 × d`。同时满足所有锚点，再在允许区间内尽量贴近原地表。若两个锚点的区间无交集，把路向等高线绕长，或者将该段明确改为台阶。
2. 再沿路中心线画左右路肩。切坡一侧从路边向上抬直到遇到原地面，填坡一侧从路边向下走直到遇到原地面。给两侧分别设坡率和最大施工宽度。走到宽度上限仍未接地时，退让走向、加宽过渡，或改为带排水口的挡墙。桥跨区域独立构造，保留下方河槽，把两端的引道接到桥台。
3. 地形先按浮点站立标高整形，铺路时按方块实际顶面排整砖、半砖和楼梯，再核对接点。例如连续 24 格升 3 格，可把上升分成六个半格节点，各段用落地的踏面连接。横坡不足半格时，保留平直通行带，在路边通过低一格的沟槽排水。

### 局部地形接回原地形

1. 沿改造边缘读取原地面和需要保留的保护列，在穿过边界的每条道路或水系记录实际接口。道路保留站立标高和路肩宽，河道保留河床、水面、宽度及流向，树根所在旧地块按保护范围处理。未知地形保持未知，生成范围先缩回已知区。
2. 从边缘与保护列向内计算距离，混合的是 `目标标高 - 原标高`。边缘变化量为零，越向内越接近完整变化量。平缓原地上的三次平滑曲线中，宽度可从 `1.5 × 高差 ÷ 允许增加的坡率` 起步。例如抬高 6 格、边界额外坡率限 0.5，需要约 18 格过渡带；遇到显著变化的原坡仍沿实际剖面重算。坡肩、陡壁和缓滩可各用不同宽度。
3. 水面和道路连接点是硬约束。把它们锁定并沿线生成床底或路基，柔化带只负责两侧地面。局部雕刻、平滑与植物定位从同一份世界坐标邻域取样，只写各自的内区。会跨分区流动的排水与沉积先按共同流域求解，将结果裁回每片。这样改造边缘可以衰减，内部施工分块仍共享同一连续地势。

### 可直接执行的约束生成

`fitRoute` 返回连续路面标高，站点按累计水平距离递增且两端有固定标高。需要换路线时由调用方增加可用距离。`roadSection` 使用同一坐标系下的站立标高。分别在两侧施工上限处额外取样，查看 `needsJoin` 是否提示仍未接回原地面。`viewCeiling` 返回可见目标前方允许的最高遮挡物顶面，可用于限制地面或树冠。

```js
function fitRoute(stations, maxGrade) {
  const anchors = stations.filter(station => Number.isFinite(station.fixedY));
  const profile = [];
  for (const { distance, originalY, fixedY } of stations) {
    let low = -Infinity, high = Infinity;
    for (const anchor of anchors) {
      const reach = maxGrade * Math.abs(distance - anchor.distance);
      low = Math.max(low, anchor.fixedY - reach);
      high = Math.min(high, anchor.fixedY + reach);
    }
    const prev = profile.at(-1);
    if (prev) {
      const reach = maxGrade * (distance - prev.distance);
      low = Math.max(low, prev.y - reach);
      high = Math.min(high, prev.y + reach);
    }
    if (low > high + 1e-9) return null;
    const y = Number.isFinite(fixedY) ? fixedY : Math.max(low, Math.min(high, originalY));
    profile.push({ distance, y });
  }
  return profile;
}

function roadSection(originalTop, centerY, offset, { halfWidth, crossFall, cutSlope, fillSlope, shoulderWidth }) {
  const across = Math.abs(offset);
  const edgeY = centerY - halfWidth * crossFall;
  if (across <= halfWidth) return { y: centerY - across * crossFall, needsJoin: false };
  const d = across - halfWidth;
  if (d > shoulderWidth + 1e-9) return { y: originalTop, needsJoin: false };
  const y = Math.max(edgeY - d * fillSlope, Math.min(edgeY + d * cutSlope, originalTop));
  return { y, needsJoin: d >= shoulderWidth - 1e-9 && Math.abs(y - originalTop) > 1e-9 };
}

function viewCeiling(x, z, eye, target, nearWidth, farWidth, clearance) {
  const dx = target.x - eye.x, dz = target.z - eye.z;
  const length2 = dx * dx + dz * dz;
  if (!length2) return null;
  const px = x - eye.x, pz = z - eye.z;
  const t = (px * dx + pz * dz) / length2;
  if (t <= 0 || t >= 1) return null;
  const halfWidth = nearWidth + (farWidth - nearWidth) * t;
  const sideways = Math.abs(dx * pz - dz * px) / Math.sqrt(length2);
  if (sideways > halfWidth) return null;
  return eye.y + (target.y - eye.y) * t - clearance;
}

// old 和 proposed 是同一矩形内的连续高程，按 z * width + x 排列。
// canEdit 为可改列范围。旧值或目标缺测的格子也作为保留边界。
function featherTerrain(old, proposed, canEdit, width, depth, featherWidth) {
  const distance = new Int32Array(width * depth).fill(-1);
  const queue = [];
  for (let i = 0; i < distance.length; i++) {
    const x = i % width, z = Math.floor(i / width);
    const border = x === 0 || z === 0 || x === width - 1 || z === depth - 1;
    if (border || !canEdit[i] || !Number.isFinite(old[i]) || !Number.isFinite(proposed[i])) {
      distance[i] = 0;
      queue.push(i);
    }
  }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], x = i % width, z = Math.floor(i / width);
    const step = distance[i] + 1;
    if (step >= featherWidth) continue;
    const neighbours = [];
    if (x > 0) neighbours.push(i - 1);
    if (x + 1 < width) neighbours.push(i + 1);
    if (z > 0) neighbours.push(i - width);
    if (z + 1 < depth) neighbours.push(i + width);
    for (const j of neighbours) {
      if (distance[j] !== -1) continue;
      distance[j] = step;
      queue.push(j);
    }
  }
  return Array.from(old, (y, i) => {
    if (distance[i] === 0) return y;
    if (distance[i] === -1) return proposed[i];
    const t = distance[i] / featherWidth;
    const weight = t * t * (3 - 2 * t);
    return y + (proposed[i] - y) * weight;
  });
}
```

## 应用到新地图和现有地形

生成新地图时按列输出实心、表层和水，再输出跨列的石拱、树与道路边缘。修改现有地形时，用同一套世界坐标计算目标状态，只对授权范围内已知方块做差分。挖掉的旧方块显式写空气，保留未授权区域、边界外既有区块和已有建筑。保留区周边用连续权重混合原高程与目标高程，河口、道路口与桥台按照既有接口标高收边。对局部分块生成，将坡度采样、树冠伸展和山脊插值所需的邻域先读入，最终只输出当前分块的数据。

## 扩建前的验收

先生成包含坡顶、坡脚和接水处的一段剖面，再生成一处入口接驳与代表性林缘。记录 `check`、`planId`、`position`、`expected`、`actual`、`status`。坡脚突变、悬空地层、越过保护边界、积水无指定去向、断开的瀑布、出入口净空受阻、树干悬空均需按坐标修正。工程扩建后重新核对下游、相邻规划和施工边界，规划隐藏时能独立移除其生成内容，覆盖处保留被替换的方块状态。
