// このアプリが読む環境変数（すべて任意）。値の解釈は lib/chat/config.ts。
// ローカルではルートの .env に書き、本番は `npx void secret put <名前>` かダッシュボードで設定する。
import { defineEnv, string } from "void/env";

export default defineEnv({
  // LLM は既定で Cloudflare Workers AI（API キー不要）。モデルを変えるときだけ設定する（既定: @cf/google/gemma-4-26b-a4b-it）
  WORKERS_AI_MODEL: string().optional(),
  // OpenRouter の API キー。設定すると Workers AI の代わりに OpenRouter（政府・自治体サイト限定の Web 検索つき）を使う
  OPENROUTER_API_KEY: string().optional(),
  // OpenRouter で使うモデル（既定: openai/gpt-6-luna）
  OPENROUTER_MODEL: string().optional(),
  // OpenRouter の Web 検索。false で無効（既定: 有効）
  OPENROUTER_WEB_SEARCH: string().optional(),
  // 不正利用対策（0 で無効）。カウンタはインスタンスごとのメモリ上に持つため目安の上限
  RATE_LIMIT_PER_MINUTE: string().optional(),
  RATE_LIMIT_PER_DAY: string().optional(),
  // 入力と履歴の上限
  MAX_INPUT_CHARS: string().optional(),
  MAX_HISTORY_MESSAGES: string().optional(),
  MAX_HISTORY_CHARS: string().optional(),
  MAX_ASSISTANT_CHARS: string().optional(),
  // 1 回の返答の最大出力トークン
  MAX_OUTPUT_TOKENS_CHAT: string().optional(),
  MAX_OUTPUT_TOKENS_SUPPORT: string().optional(),
  // 検索インデックスへの取り込み API（/api/admin/ingest）の合言葉。32 文字以上。未設定ならこの API は使えない
  INGEST_TOKEN: string().optional(),
  // 検索・出典に使ってよいドメイン（カンマ区切り。既定: go.jp,lg.jp）
  SEARCH_ALLOWED_DOMAINS: string().optional(),
});
