// node:sqlite で D1 の最小限の API を真似る（スキーマは db/schema.sql をそのまま使う）。テストと bench/retrieval.ts で使う
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { D1Like, D1Statement } from "@/lib/rag/store";

export function fakeD1(): D1Like {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("db/schema.sql", "utf8"));
  const stmt = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    all: async <T,>() => ({ results: db.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => db.prepare(sql).run(...(values as never[])),
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec("BEGIN");
      try {
        for (const s of list) await s.run();
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
