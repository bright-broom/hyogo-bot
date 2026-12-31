import { useEffect, useRef, useState } from "react";
import { isAbortError, streamChat } from "@/lib/client/chat-stream";
import { useStickToBottom } from "@/lib/client/useStickToBottom";
import type { Mode } from "@/lib/chat/types";
import { type Municipality, isMunicipality, municipalityLabel } from "@/lib/rag/places";
import { ChatView, type Message } from "./chat/ChatView";
import { Composer } from "./chat/Composer";
import { DisplaySettings, type FontSize, isFontSize } from "./DisplaySettings";
import { FuriganaContext } from "./Furigana";
import { Landing } from "./Landing";
import { Swallow } from "./Swallow";
import { TownPicker } from "./map/TownPicker";
import { useSpeechRecognition } from "./useSpeechRecognition";

const MAX_INPUT = 2000;
const SUPPORT_START = "使える支援制度を探したいです。";

// 設定はブラウザに保存する（文字サイズのキーは public/init.js と同じ）
const FURIGANA_KEY = "bb-hyogo-bot:furigana";
const FONT_SIZE_KEY = "bb-hyogo-bot:font-size";
const EASY_JAPANESE_KEY = "bb-hyogo-bot:easy-japanese";
const PLACE_KEY = "bb-hyogo-bot:place";

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // プライベートモード等で保存できなくても動作は続ける
  }
}

function loadFontSize(): FontSize {
  const v = load(FONT_SIZE_KEY);
  return isFontSize(v) ? v : "normal";
}

function loadPlace(): Municipality | null {
  const v = load(PLACE_KEY);
  return isMunicipality(v) ? v : null;
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>("chat");
  const [furigana, setFurigana] = useState(() => load(FURIGANA_KEY) === "on");
  const [fontSize, setFontSize] = useState(loadFontSize);
  const [easyJapanese, setEasyJapanese] = useState(() => load(EASY_JAPANESE_KEY) === "true");
  const [place, setPlace] = useState(loadPlace);
  const threadRef = useRef<HTMLElement>(null);
  // スクリーンリーダー向けの短いお知らせ（回答の本文を 1 文字ずつ読み上げさせないため）
  const [announcement, setAnnouncement] = useState("");
  // 生成中のリクエスト（「新しい相談」や画面を離れたときに中断する）
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const inChat = messages.length > 0;
  // 画面が切り替わったら先頭から見せる
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [inChat]);

  // 音声入力開始時点で入力欄にあったテキスト（認識結果はこの後ろに追記する）
  const voiceBaseRef = useRef("");
  const speech = useSpeechRecognition((transcript) => {
    setInput(voiceBaseRef.current + transcript);
  });

  function toggleVoiceInput() {
    if (speech.listening) {
      speech.stop();
    } else {
      voiceBaseRef.current = input;
      speech.start();
    }
  }

  function changeFontSize(value: FontSize) {
    setFontSize(value);
    document.documentElement.dataset.fontSize = value;
    save(FONT_SIZE_KEY, value);
  }

  function changeFurigana(value: boolean) {
    setFurigana(value);
    save(FURIGANA_KEY, value ? "on" : "off");
  }

  function changeEasyJapanese(value: boolean) {
    setEasyJapanese(value);
    save(EASY_JAPANESE_KEY, String(value));
  }

  function changePlace(value: Municipality | null) {
    setPlace(value);
    save(PLACE_KEY, value ?? "");
  }

  const { atBottom, scrollToBottom } = useStickToBottom(threadRef, [messages], inChat);

  // 支援制度探しモードを新しい会話として始める（それまでの相談内容は送らない）
  function startSupport() {
    if (loading) return;
    setMode("support");
    send(SUPPORT_START, [], "support");
  }

  // 例文を入力欄に入れて、書きかえられる状態にする
  function fillExample(text: string) {
    setInput(text);
    window.scrollTo({ top: 0 });
    document.getElementById("ask-input")?.focus();
  }

  async function send(rawText: string, prev: Message[] = messages, currentMode: Mode = mode) {
    const text = rawText.trim();
    if (!text || loading) return;
    speech.cancel();

    const history: Message[] = [
      ...prev.filter((m) => !m.error),
      { role: "user", content: text },
    ];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setLoading(true);
    setAnnouncement("");
    // 送ったら最新の位置に戻す
    requestAnimationFrame(() => scrollToBottom("smooth"));

    // 前の回答がまだ流れていれば止めてから新しく送る
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat(
        { messages: history, mode: currentMode, easyJapanese, place: place ?? undefined },
        {
          signal: controller.signal,
          onText: (reply) => setMessages([...history, { role: "assistant", content: reply }]),
        },
      );
      setAnnouncement("ブルームの回答が届きました。");
    } catch (err) {
      if (isAbortError(err)) {
        // 「停止」した場合は途中までの回答を残す（空なら消す）。「新しい相談」では会話ごと消えている
        setMessages((cur) => {
          const last = cur[cur.length - 1];
          if (!last || last.role !== "assistant") return cur;
          return last.content
            ? [...cur.slice(0, -1), { ...last, stopped: true }]
            : cur.slice(0, -1);
        });
        return;
      }
      const msg = err instanceof Error && err.message ? err.message : "エラーが発生しました。";
      setMessages([...history, { role: "assistant", content: msg, error: true }]);
      setAnnouncement(`エラー: ${msg}`);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setAnnouncement("回答を停止しました。");
  }

  // エラーになった質問をもう一度送る
  function retry(errorIndex: number) {
    const before = messages.slice(0, errorIndex);
    const lastUser = before.length - 1;
    if (lastUser < 0 || before[lastUser].role !== "user") return;
    send(before[lastUser].content, before.slice(0, lastUser));
  }

  function reset() {
    // 回答の途中でも「新しい相談」を押せるようにし、生成中のリクエストは中断する
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    speech.cancel();
    setMode("chat");
    setMessages([]);
    setInput("");

  }

  const brand = (
    <button type="button" className="brand" onClick={reset} aria-label="BrightBroom Bot 兵庫県版 トップに戻る">
      <Swallow className="brand-bird" />
      <span className="brand-name">
        BrightBroom Bot
        <small>兵庫県版</small>
      </span>
    </button>
  );

  const micButton = speech.supported ? (
    <button
      type="button"
      className={`mic${speech.listening ? " listening" : ""}`}
      onClick={toggleVoiceInput}
      disabled={loading}
      aria-label={speech.listening ? "音声入力を停止" : "音声で入力"}
      aria-pressed={speech.listening}
      title={speech.listening ? "音声入力を停止" : "音声で入力"}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"
        />
      </svg>
    </button>
  ) : null;

  const settings = (
    <DisplaySettings
      fontSize={fontSize}
      onFontSize={changeFontSize}
      furigana={furigana}
      onFurigana={changeFurigana}
      easyJapanese={easyJapanese}
      onEasyJapanese={changeEasyJapanese}
    />
  );

  const example = place ? `例：${municipalityLabel(place)}から近いパスポートの窓口は？` : "例：パスポートの更新に必要なものは？";
  const composer = (
    <>
      <Composer
        key={inChat ? "chat" : "ask"}
        id={inChat ? "message-input" : "ask-input"}
        large={!inChat}
        value={input}
        onChange={setInput}
        onSubmit={() => send(input)}
        busy={loading}
        onStop={stop}
        maxLength={MAX_INPUT}
        placeholder={speech.listening ? "お話しください…" : !inChat ? example : mode === "support" ? "状況を書く" : "続けて質問する"}
        extra={micButton}
      />
      {speech.error && (
        <p className="voice-error" role="alert">
          {speech.error}
        </p>
      )}
    </>
  );

  const shared = {
    brand,
    settings,
    composer,
    picker: <TownPicker place={place} onChange={changePlace} />,
    place,
    onPlace: changePlace,
    onAsk: (text: string) => send(text),
  };

  return (
    <FuriganaContext.Provider value={furigana}>
      <div className={furigana ? "furigana-on" : undefined}>
        {inChat ? (
          <ChatView
            {...shared}
            mode={mode}
            messages={messages}
            loading={loading}
            announcement={announcement}
            threadRef={threadRef}
            atBottom={atBottom}
            onJump={() => scrollToBottom("smooth")}
            onRetry={retry}
            onReset={reset}
          />
        ) : (
          <Landing {...shared} onExample={fillExample} onSupport={startSupport} />
        )}
      </div>
    </FuriganaContext.Provider>
  );
}
