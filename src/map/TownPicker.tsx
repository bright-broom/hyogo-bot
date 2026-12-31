import { Button } from "react-aria-components/Button";
import { Header } from "react-aria-components/Header";
import { ListBox, ListBoxItem, ListBoxSection } from "react-aria-components/ListBox";
import { Popover } from "react-aria-components/Popover";
import { Label, Select } from "react-aria-components/Select";
import { type Municipality, isMunicipality, municipalityLabel } from "@/lib/rag/places";
import { type Region, TOWNS } from "./hyogo-map";

const REGIONS: readonly { region: Region; label: string }[] = [
  { region: "阪神", label: "神戸・阪神" },
  { region: "播磨", label: "播磨" },
  { region: "但馬", label: "但馬" },
  { region: "丹波", label: "丹波" },
  { region: "淡路", label: "淡路" },
];
const NONE = "none";

/** お住まいの市町を一覧から選ぶ */
export function TownPicker({ place, onChange }: { place: Municipality | null; onChange: (p: Municipality | null) => void }) {
  return (
    <Select
      className="town-picker"
      selectedKey={place ?? NONE}
      onSelectionChange={(key) => onChange(isMunicipality(key) ? key : null)}
    >
      <Label className="town-picker-label">お住まい</Label>
      <Button className="town-picker-button">
        <span>{place ? municipalityLabel(place) : "市町を選ぶ"}</span>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Button>
      <Popover className="popover town-popover">
        <ListBox className="town-list">
          <ListBoxItem id={NONE} className="town-item town-item-none" textValue="選ばない">
            選ばない
          </ListBoxItem>
          {REGIONS.map((r) => (
            <ListBoxSection key={r.region} className="town-section">
              <Header className="town-region">{r.label}</Header>
              {TOWNS.filter((t) => t.region === r.region).map((t) => (
                <ListBoxItem key={t.name} id={t.name} className="town-item" textValue={municipalityLabel(t.name)}>
                  {municipalityLabel(t.name)}
                </ListBoxItem>
              ))}
            </ListBoxSection>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}
