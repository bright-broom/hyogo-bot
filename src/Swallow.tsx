/** キャラクター「ブルーム」（常磐色のツバメ）。public/bot-avatar.webp と同じ姿を、背景なしで描く */
export function SwallowShape() {
  return (
    <>
      <path
        className="swallow-body"
        d="M147 88a45 45 0 0 1 90 0v40c0 46-34 78-80 78-18 0-32-4-46-11L60 238l18-40-48 17 45-45Z"
      />
      <path className="swallow-belly" d="M223 142c0-34-46-38-51-4-4 27-26 50-57 55 48 14 108-3 108-51Z" />
      <path className="swallow-belly" d="M148 140h16c0 38-46 50-92 31 44 8 76-3 76-31Z" />
      <circle className="swallow-belly" cx="198" cy="72" r="7" />
      <path className="swallow-beak" d="m221 68 30 9-30 10Z" />
      <circle className="swallow-beak" cx="217" cy="104" r="8" />
    </>
  );
}

export function Swallow({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="20 32 240 212" aria-hidden="true">
      <SwallowShape />
    </svg>
  );
}
