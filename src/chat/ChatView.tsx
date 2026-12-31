import { type ReactNode, type RefObject, useContext } from "react";
import { parseAnswer } from "@/lib/client/answer";
import type { Mode } from "@/lib/chat/types";
import type { Municipality } from "@/lib/rag/places";
import { FuriganaContext, FuriganaText } from "../Furigana";
import { Markdown } from "../Markdown";
import { Swallow } from "../Swallow";
import { HyogoMap } from "../map/HyogoMap";
import { MessageActions, SourceList, TypingIndicator } from "./MessageActions";

export type Message = { role: "user" | "assistant"; content: string; error?: boolean; stopped?: boolean };

// 支援制度モードで、何往復か聞き取ったあとに出すワンタップの返答
const SUPPORT_FINISH = { label: "この内容で制度を案内して", text: "今の内容で、使えそうな制度を案内してください。" };
// 通常の相談で、回答のあとに続けて聞きやすいこと
const FOLLOW_UPS = ["必要なものを一覧にして", "窓口の場所と受付時間は？", "もっとやさしい言葉で説明して"].map((text) => ({ label: text, text }));

type Props = {
  brand: ReactNode;
  settings: ReactNode;
  picker: ReactNode;
  composer: ReactNode;
  place: Municipality | null;
  onPlace: (p: Municipality) => void;
  mode: Mode;
  messages: readonly Message[];
  loading: boolean;
  announcement: string;
  threadRef: RefObject<HTMLElement | null>;
  atBottom: boolean;
  onJump: () => void;
  onAsk: (text: string) => void;
  onRetry: (index: number) => void;
  onReset: () => void;
};

function UserMessage({ content }: { content: string }) {
  return (
    <div className="message-user" data-question>
      <span className="visually-hidden">あなた: </span>
      <FuriganaText text={content} />
    </div>
  );
}

function BotMessage({ message: m, streaming, onRetry }: { message: Message; streaming: boolean; onRetry: () => void }) {
  const furigana = useContext(FuriganaContext);
  const { body, sources } = m.error ? { body: m.content, sources: [] } : parseAnswer(m.content);
  return (
    <div className={`message-bot${m.error ? " error" : ""}`}>
      <Swallow className="message-bird" />
      {/* 生成中のメッセージは文字列が変わり続けるため、完了してから振り仮名を付ける */}
      <FuriganaContext.Provider value={furigana && !streaming}>
        <div className="message-body" role={m.error ? "alert" : undefined}>
          <span className="visually-hidden">{m.error ? "エラー: " : "ブルーム: "}</span>
          {!m.content ? streaming && <TypingIndicator /> : m.error ? <p>{m.content}</p> : <Markdown text={body} />}
          {m.stopped && <p className="stopped-note">回答を途中で停止しました。</p>}
          {sources.length > 0 && <SourceList sources={sources} />}
          {!streaming && m.content && (
            <MessageActions text={m.error ? undefined : m.content} onRetry={m.error || m.stopped ? onRetry : undefined} />
          )}
        </div>
      </FuriganaContext.Provider>
    </div>
  );
}

export function ChatView(p: Props) {
  const { messages, loading, mode } = p;
  const last = messages[messages.length - 1];
  const asked = messages.filter((m) => m.role === "user").map((m) => m.content);
  const answered = !loading && last?.role === "assistant" && !last.error && !last.stopped;
  const replies = !answered
    ? []
    : mode === "support"
      ? asked.length >= 3 && !asked.includes(SUPPORT_FINISH.text)
        ? [SUPPORT_FINISH]
        : []
      : FOLLOW_UPS.filter((f) => !asked.includes(f.text));

  return (
    <div className="chat">
      <aside className="rail" aria-label="お住まいと表示の設定">
        {p.brand}
        <div className="rail-map">
          <HyogoMap place={p.place} onSelect={p.onPlace} />
        </div>
        {p.picker}
        <button type="button" className="new-chat" onClick={p.onReset}>
          新しい相談
        </button>
        {p.settings}
      </aside>

      <main className="thread" ref={p.threadRef} aria-label="会話" aria-busy={loading}>
        <div className="thread-inner">
          <h1 className={mode === "support" ? "thread-title" : "visually-hidden"}>
            {mode === "support" ? <FuriganaText text="使える支援制度を探す" /> : "手続きの相談"}
          </h1>
          {messages.map((m, i) =>
            m.role === "user" ? (
              <UserMessage key={i} content={m.content} />
            ) : (
              <BotMessage key={i} message={m} streaming={loading && i === messages.length - 1} onRetry={() => p.onRetry(i)} />
            ),
          )}
          {replies.length > 0 && (
            <ul className="replies" aria-label="続けて聞く">
              {replies.map((r) => (
                <li key={r.text}>
                  <button type="button" className="chip" onClick={() => p.onAsk(r.text)}>
                    <FuriganaText text={r.label} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!p.atBottom && (
          <button type="button" className="jump-latest" onClick={p.onJump}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path fill="currentColor" d="M12 16.5 5 9.5 6.4 8.1l5.6 5.6 5.6-5.6L19 9.5z" />
            </svg>
            続きを見る
          </button>
        )}
      </main>

      <div className="dock">
        <div className="dock-inner">{p.composer}</div>
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {p.announcement}
      </p>
    </div>
  );
}
