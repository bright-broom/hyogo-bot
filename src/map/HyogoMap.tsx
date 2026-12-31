import { useEffect, useRef, useState } from "react";
import { type Municipality, municipalityLabel } from "@/lib/rag/places";
import { SwallowShape } from "../Swallow";
import { MAP_WIDTH, type Region, TOWNS } from "./hyogo-map";

const REGION_LABELS: readonly { region: Region; label: string; x: number; y: number }[] = [
  { region: "但馬", label: "但馬", x: 262, y: 178 },
  { region: "丹波", label: "丹波", x: 478, y: 372 },
  { region: "播磨", label: "播磨", x: 248, y: 452 },
  { region: "阪神", label: "神戸・阪神", x: 520, y: 566 },
  { region: "淡路", label: "淡路", x: 312, y: 862 },
];

/** まだ選んでいないときにブルームがいる場所（播磨灘の上） */
const HOME = { x: 92, y: 812 };

const find = (name: Municipality | null) => TOWNS.find((t) => t.name === name);

function NameTag({ name }: { name: Municipality }) {
  const town = find(name);
  if (!town) return null;
  const label = municipalityLabel(name);
  const width = label.length * 32 + 36;
  const x = Math.min(Math.max(town.center[0], width / 2), MAP_WIDTH - width / 2);
  return (
    <g className="map-tag" transform={`translate(${x} ${town.center[1] + 12})`}>
      <rect x={-width / 2} width={width} height={54} rx={10} />
      <text y={38}>{label}</text>
    </g>
  );
}

/**
 * 市町を押して選べる兵庫県の地図。選ぶとブルームがその市町へ飛んでいく。
 * キーボードと読み上げでは、同じことができる一覧（TownPicker）を使ってもらうため、地図は読み上げの対象から外す。
 */
export function HyogoMap({ place, onSelect }: { place: Municipality | null; onSelect: (p: Municipality) => void }) {
  const [hovered, setHovered] = useState<Municipality | null>(null);
  const [left, setLeft] = useState(false);
  const selected = find(place);
  const [x, y] = selected?.center ?? [HOME.x, HOME.y];
  const lastX = useRef(x);

  // 進む向きに顔を向ける
  useEffect(() => {
    if (x !== lastX.current) setLeft(x < lastX.current);
    lastX.current = x;
  }, [x]);

  return (
    <svg className="map" viewBox="-6 -64 690 1070" aria-hidden="true">
      <g onPointerLeave={() => setHovered(null)}>
        {TOWNS.map((t) => (
          <path
            key={t.name}
            className="map-town"
            data-region={t.region}
            data-selected={t.name === place || undefined}
            d={t.path}
            onClick={() => onSelect(t.name)}
            onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(t.name)}
          />
        ))}
      </g>
      {REGION_LABELS.map((r) =>
        r.region === selected?.region ? null : (
          <text key={r.region} className="map-region" x={r.x} y={r.y}>
            {r.label}
          </text>
        ),
      )}
      {place && <NameTag name={place} />}
      {hovered && hovered !== place && <NameTag name={hovered} />}
      {!place && (
        <text className="map-hint" x={0} y={870}>
          <tspan x={0}>お住まいの市町を</tspan>
          <tspan x={0} dy={42}>
            押してください
          </tspan>
        </text>
      )}
      <g className="map-bird" style={{ transform: `translate(${x}px, ${y}px)` }}>
        <g key={place ?? "home"} className={place ? "map-bird-hop" : undefined}>
          <g transform={`scale(${left ? -0.46 : 0.46} 0.46) translate(-140 -238)`}>
            <SwallowShape />
          </g>
        </g>
      </g>
    </svg>
  );
}
