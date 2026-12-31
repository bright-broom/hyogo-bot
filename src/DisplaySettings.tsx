import type { ReactNode } from "react";
import { Button } from "react-aria-components/Button";
import { Dialog, DialogTrigger } from "react-aria-components/Dialog";
import { Popover } from "react-aria-components/Popover";
import { Switch } from "react-aria-components/Switch";
import { ToggleButton } from "react-aria-components/ToggleButton";
import { ToggleButtonGroup } from "react-aria-components/ToggleButtonGroup";

// 文字サイズ（html 要素の data-font-size 属性で切り替え。文字の大きさは rem で指定しているので追従する）
const FONT_SIZES = [
  { value: "normal", label: "標準" },
  { value: "large", label: "大" },
  { value: "xlarge", label: "特大" },
] as const;
export type FontSize = (typeof FONT_SIZES)[number]["value"];

export function isFontSize(v: unknown): v is FontSize {
  return FONT_SIZES.some((f) => f.value === v);
}

export type DisplaySettingsProps = {
  fontSize: FontSize;
  onFontSize: (v: FontSize) => void;
  furigana: boolean;
  onFurigana: (v: boolean) => void;
  easyJapanese: boolean;
  onEasyJapanese: (v: boolean) => void;
};

function SettingSwitch({ label, hint, isSelected, onChange }: { label: ReactNode; hint: string; isSelected: boolean; onChange: (v: boolean) => void }) {
  return (
    <Switch className="setting-switch" isSelected={isSelected} onChange={onChange}>
      <span>
        <span className="setting-name">{label}</span>
        <span className="setting-hint">{hint}</span>
      </span>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
    </Switch>
  );
}

const FURIGANA_LABEL = (
  <>
    <ruby>
      漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp>
    </ruby>
    にふりがな
  </>
);

/** 文字の大きさ・ふりがな・やさしい日本語 */
export function DisplaySettings(p: DisplaySettingsProps) {
  return (
    <DialogTrigger>
      <Button className="settings-button" aria-label="文字・ふりがなの設定">
        <span className="settings-icon" aria-hidden="true">
          あ
        </span>
        <span className="settings-text" aria-hidden="true">
          <span>文字・</span>
          <span>ふりがな</span>
        </span>
      </Button>
      <Popover className="popover" placement="bottom end">
        <Dialog className="settings-panel" aria-label="文字・ふりがなの設定">
          <p className="setting-name">文字の大きさ</p>
          <ToggleButtonGroup
            className="font-sizes"
            aria-label="文字の大きさ"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[p.fontSize]}
            onSelectionChange={(keys) => {
              const [next] = keys;
              if (isFontSize(next)) p.onFontSize(next);
            }}
          >
            {FONT_SIZES.map((f) => (
              <ToggleButton key={f.value} id={f.value} className="font-size" data-size={f.value}>
                {f.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <SettingSwitch label={FURIGANA_LABEL} hint="読み方を漢字の上に出します" isSelected={p.furigana} onChange={p.onFurigana} />
          <SettingSwitch
            label="やさしい日本語"
            hint="次の回答から、短くやさしい言葉で答えます"
            isSelected={p.easyJapanese}
            onChange={p.onEasyJapanese}
          />
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
