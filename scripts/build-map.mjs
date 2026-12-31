// 兵庫県の地図（src/map/hyogo-map.ts）を作り直す。市町の境界が変わったときだけ手で実行する:
//   node scripts/build-map.mjs
// 元データ: 国土数値情報（行政区域データ、国土交通省）をスマートニュース メディア研究所が軽量化したもの
import { writeFileSync } from "node:fs";
import { merge } from "topojson-client";

const SOURCE =
  "https://raw.githubusercontent.com/smartnews-smri/japan-topography/main/data/municipality/topojson/s0010/N03-21_28_210101.json";
const REGIONS = {
  但馬: ["豊岡", "養父", "朝来", "香美", "新温泉"],
  丹波: ["丹波篠山", "丹波"],
  阪神: ["神戸", "尼崎", "西宮", "芦屋", "伊丹", "宝塚", "川西", "三田", "猪名川"],
  淡路: ["洲本", "南あわじ", "淡路"],
};
const HEIGHT = 1000;
const MARGIN = 12;
/** これより小さい島は、画面では点にしかならないので省く（地図の単位の 2 乗） */
const MIN_AREA = 14;

const topology = await (await fetch(SOURCE)).json();
const object = Object.values(topology.objects)[0];

// 神戸市の区は 1 つにまとめる。「市」「町」は lib/rag/places.ts に合わせて外す
const groups = new Map();
for (const g of object.geometries) {
  const p = g.properties;
  const full = p.N03_003?.endsWith("市") ? p.N03_003 : p.N03_004;
  const name = full.replace(/[市町]$/, "");
  groups.set(name, [...(groups.get(name) ?? []), g]);
}

const LAT = Math.cos((35 * Math.PI) / 180);
const shapes = [...groups].map(([name, gs]) => [name, merge(topology, gs).coordinates.map((poly) => poly[0].map(([x, y]) => [x * LAT, -y]))]);
const points = shapes.flatMap(([, rings]) => rings.flat());
const minX = Math.min(...points.map((p) => p[0]));
const maxX = Math.max(...points.map((p) => p[0]));
const minY = Math.min(...points.map((p) => p[1]));
const maxY = Math.max(...points.map((p) => p[1]));
const k = (HEIGHT - MARGIN * 2) / (maxY - minY);
const project = ([x, y]) => [Math.round(((x - minX) * k + MARGIN) * 10) / 10, Math.round(((y - minY) * k + MARGIN) * 10) / 10];

const cross = (ring, fn) => ring.reduce((sum, p, i) => sum + fn(p, ring[(i + 1) % ring.length]), 0);
const signedArea = (ring) => cross(ring, (a, b) => a[0] * b[1] - b[0] * a[1]) / 2;
function centroid(ring) {
  const a = signedArea(ring) * 6;
  return [0, 1].map((i) => Math.round(cross(ring, (p, q) => (p[i] + q[i]) * (p[0] * q[1] - q[0] * p[1])) / a));
}

const towns = shapes.map(([name, rings]) => {
  const flat = rings.map((r) => r.map(project)).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  const kept = flat.filter((r, i) => i === 0 || Math.abs(signedArea(r)) >= MIN_AREA);
  const region = Object.keys(REGIONS).find((r) => REGIONS[r].includes(name)) ?? "播磨";
  return {
    name,
    region,
    center: centroid(flat[0]),
    path: kept.map((r) => `M${r.slice(0, -1).map((p) => p.join(" ")).join("L")}Z`).join(""),
  };
});
if (towns.length !== 41) throw new Error(`市町が 41 件ではありません: ${towns.length}`);

writeFileSync(
  new URL("../src/map/hyogo-map.ts", import.meta.url),
  `// scripts/build-map.mjs が作るファイル。手で直さない。
// 「国土数値情報（行政区域データ）」（国土交通省）をスマートニュース メディア研究所が加工したものを、さらに加工して作成
import type { Municipality } from "@/lib/rag/places";

export type Region = "但馬" | "丹波" | "播磨" | "阪神" | "淡路";
export type Town = { name: Municipality; region: Region; center: readonly [number, number]; path: string };

export const MAP_WIDTH = ${Math.ceil((maxX - minX) * k + MARGIN * 2)};
export const MAP_HEIGHT = ${HEIGHT};

export const TOWNS: readonly Town[] = ${JSON.stringify(towns, null, 1)};
`,
);
console.log(towns.map((t) => `${t.name}:${t.region}:${t.center}`).join(" "));
