// 回答を画面に流す前の書きかえ（出典のリンク化・数字の照合）に共通する型

export type TextTransform = {
  /** 届いた文字列を渡すと、画面に出してよい分だけ返す（書きかけの分は次まで持ち越す） */
  push(text: string): string;
  /** 最後に、持ち越していた分を返す */
  flush(): string;
};

/** 複数の書きかえを順につなげる */
export function chain(...transforms: readonly TextTransform[]): TextTransform {
  return {
    push: (text) => transforms.reduce((t, x) => x.push(t), text),
    flush: () => transforms.reduce((t, x) => x.push(t) + x.flush(), ""),
  };
}
