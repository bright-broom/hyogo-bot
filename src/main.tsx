import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// BIZ UDPゴシック（読みやすさを優先したユニバーサルデザイン書体。自サイトから配信。CSP で外部フォントは禁止）。
// 文字の範囲ごとに細かく分かれていて、画面に出た文字の分だけ読み込まれる
import "@fontsource/biz-udpgothic/400.css";
import "@fontsource/biz-udpgothic/700.css";
import "./globals.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
