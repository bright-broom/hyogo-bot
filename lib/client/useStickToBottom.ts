"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

/** 末尾からこの距離（px）以内なら「最新を見ている」とみなす */
const NEAR_BOTTOM_PX = 120;
/** 質問を画面の上端に寄せるときの余白（px） */
const QUESTION_MARGIN_PX = 24;

/**
 * チャットのスクロール制御。
 * 利用者が最新付近を見ているときだけ新しい内容に合わせて自動でスクロールし、
 * 長い回答では、質問（data-question の要素）が上端に来たところで止め、回答の先頭から読めるようにする。
 * 過去の回答を読み返しているときは勝手に動かさない（代わりに「最新へ」ボタンを出す）。
 * active には、container が画面に出ているかを渡す（トップ画面のあいだは要素がまだないため）。
 */
export function useStickToBottom(container: RefObject<HTMLElement | null>, deps: unknown[], active = true) {
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);

  useEffect(() => {
    const el = container.current;
    if (!active || !el) return;
    atBottomRef.current = true;
    setAtBottom(true);
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
      atBottomRef.current = near;
      setAtBottom(near);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [container, active]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = container.current;
      if (!el) return;
      atBottomRef.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [container],
  );

  useEffect(() => {
    const el = container.current;
    if (!el || !atBottomRef.current) return;
    const questions = [...el.querySelectorAll<HTMLElement>("[data-question]")];
    const limit = questions.length > 1 ? questions.at(-1)!.offsetTop - QUESTION_MARGIN_PX : 0;
    el.scrollTo({ top: Math.min(el.scrollHeight - el.clientHeight, limit) });
    // 上端で止めたときはスクロールが起きないこともあるので、続きがあるかをここでも確かめる
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { atBottom, scrollToBottom };
}
