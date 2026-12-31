import type { ReactNode } from "react";
import { type Municipality, municipalityLabel } from "@/lib/rag/places";
import { FuriganaText } from "./Furigana";
import { Swallow } from "./Swallow";
import { HyogoMap } from "./map/HyogoMap";

const SUGGESTIONS = ["パスポートの申請はどこでできる？", "引っ越しのときに必要な手続きは？", "自動車税の納付期限はいつ？"];

// 県の公式ページに答えがある質問を、場面ごとに並べる（検索の評価 bench/questions/retrieval_hyogo.json も参照）
const TOPICS: readonly { title: string; questions: readonly string[] }[] = [
  {
    title: "パスポート",
    questions: ["パスポートの更新に必要なものは？", "パスポートの手数料はいくら？", "パスポートの申請窓口の住所と受付時間は？"],
  },
  {
    title: "運転免許",
    questions: ["運転免許の更新はどこでできる？", "免許証をなくしたときの再交付は？", "高齢者の免許更新で必要な講習は？"],
  },
  {
    title: "住まい・引っ越し",
    questions: ["県営住宅の申し込み方法は？", "県営住宅に入れる条件は？", "引っ越しで必要な市役所の手続きは？"],
  },
  {
    title: "子育て・学校",
    questions: ["児童手当はどうやって申請する？", "高校の授業料の支援はある？", "不妊治療の助成はある？"],
  },
  {
    title: "税金",
    questions: ["県税事務所の場所と電話番号は？", "自動車税の減免を受けられるのはどんな人？", "確定申告が必要なのはどんな人？"],
  },
  {
    title: "仕事・お金",
    questions: ["兵庫県の最低賃金はいくら？", "会社を辞めたあとに必要な手続きは？", "生活費に困ったときの相談先は？"],
  },
];

// 押すと、その言語の質問の例を入力欄に入れる（同じ言語で回答が返る）
const LANGUAGES = [
  { lang: "en", label: "English", example: "Where can I apply for a passport in Hyogo?" },
  { lang: "zh-Hans", label: "中文", example: "在兵库县，搬家时需要办理哪些手续？" },
  { lang: "ko", label: "한국어", example: "효고현에서 이사할 때 필요한 절차는 무엇인가요?" },
  { lang: "vi", label: "Tiếng Việt", example: "Tôi cần làm thủ tục gì khi chuyển nhà ở Hyogo?" },
  { lang: "pt", label: "Português", example: "Que procedimentos preciso fazer ao me mudar em Hyogo?" },
] as const;

type Props = {
  brand: ReactNode;
  settings: ReactNode;
  picker: ReactNode;
  composer: ReactNode;
  place: Municipality | null;
  onPlace: (p: Municipality) => void;
  onAsk: (question: string) => void;
  onExample: (question: string) => void;
  onSupport: () => void;
};

export function Landing({ brand, settings, picker, composer, place, onPlace, onAsk, onExample, onSupport }: Props) {
  return (
    <div className="landing">
      <main>
        <section className="hero" aria-labelledby="hero-title">
          <header className="topbar">
            {brand}
            {settings}
          </header>
          <div className="hero-ask">
            <h1 id="hero-title">
              <span>
                <FuriganaText text="兵庫の手続き、" />
              </span>
              <span>
                <FuriganaText text="窓口まで案内します。" />
              </span>
            </h1>
            <p className="hero-lead">
              <FuriganaText text="県の公式ページから探して、出典をつけて答えます。" />
            </p>
            <div className="hero-place">
              {picker}
              <p>
                <FuriganaText text={place ? `${municipalityLabel(place)}に合わせて案内します。` : "選ばなくても質問できます。"} />
              </p>
            </div>
            {composer}
            <ul className="suggestions">
              {SUGGESTIONS.map((q) => (
                <li key={q}>
                  <button type="button" className="chip" onClick={() => onAsk(q)}>
                    <FuriganaText text={q} />
                  </button>
                </li>
              ))}
            </ul>
            <p className="hero-notice">
              <FuriganaText text="個人が運営する非公式の AI です。兵庫県の公式サービスではありません。回答には誤りがあることがあるので、大事なことは窓口で確かめてください。" />
            </p>
          </div>
          <div className="hero-map">
            <HyogoMap place={place} onSelect={onPlace} />
          </div>
        </section>

        <section className="topics" aria-labelledby="topics-title">
          <h2 id="topics-title">
            <FuriganaText text="よくある質問から選ぶ" />
          </h2>
          <div className="topic-grid">
            {TOPICS.map((t) => (
              <div key={t.title} className="topic">
                <h3>
                  <FuriganaText text={t.title} />
                </h3>
                <ul>
                  {t.questions.map((q) => (
                    <li key={q}>
                      <button type="button" onClick={() => onAsk(q)}>
                        <FuriganaText text={q} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="support" aria-labelledby="support-title">
          <Swallow className="support-bird" />
          <div>
            <h2 id="support-title">
              <FuriganaText text="使える支援制度を、一緒に探します" />
            </h2>
            <p>
              <FuriganaText text="困っていることや家族のことを、1 つずつお聞きします。答えに合わせて、使えそうな給付・手当・減免・相談窓口を案内します。名前や詳しい住所は聞きません。" />
            </p>
          </div>
          <button type="button" className="support-button" onClick={onSupport}>
            <FuriganaText text="支援制度を探す" />
          </button>
        </section>
      </main>

      <footer className="footer">
        <div className="languages">
          <p>
            <FuriganaText text="ほかの言語でも質問できます" />
          </p>
          <ul>
            {LANGUAGES.map((l) => (
              <li key={l.lang}>
                <button type="button" lang={l.lang} onClick={() => onExample(l.example)}>
                  {l.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <p>
          <FuriganaText text="運営は BrightBroom（個人）です。" />
          <a href="https://github.com/bright-broom/hyogo-bot" target="_blank" rel="noopener noreferrer">
            ソースコード（GitHub）
          </a>
        </p>
        <p>
          <FuriganaText text="地図は「国土数値情報（行政区域データ）」（国土交通省）をスマートニュース メディア研究所が加工したものを、さらに加工して作成しました。" />
        </p>
      </footer>
    </div>
  );
}
