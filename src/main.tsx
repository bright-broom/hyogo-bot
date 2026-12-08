import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// デジタル庁デザインシステムの標準書体 Noto Sans JP（自サイトから配信。CSP で外部フォントは禁止）。
// Next.js 版と同じく欧文部分だけ読み込み、日本語は端末の標準フォントで表示する（転送量を抑えるため）
import "@fontsource/noto-sans-jp/latin-400.css";
import "@fontsource/noto-sans-jp/latin-700.css";
// デジタル庁デザインシステム公式デザイントークン（CSS カスタムプロパティ）
import "@digital-go-jp/design-tokens/dist/tokens.css";
import "./globals.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
