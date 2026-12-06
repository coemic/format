/**
 * 規格の JSON テキスト(文書・ヘッダー・manifest)の解析。
 * UTF-8 として正しく、JSON として正しく、どのオブジェクトにもメンバー名の重複が無いものだけを受け付ける
 * (Coemic Document 1.0 の 3.1)。`JSON.parse` は重複を後勝ちで黙って畳むので、テキストの段階で調べる
 */

// BOM は JSON テキストに含まれない(RFC 8259 の 8.1)。除去せずに残し、JSON として読めないようにする
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** JSON テキストを解析できない理由 */
export class JsonTextError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JsonTextError";
  }
}

/** バイト列か文字列の JSON テキストを解析する。不正な UTF-8・JSON・重複したメンバー名は JsonTextError */
export function parseJsonText(input: Uint8Array | string): unknown {
  let text: string;
  try {
    text = typeof input === "string" ? input : decoder.decode(input);
  } catch (cause) {
    throw new JsonTextError("UTF-8 として正しくありません", { cause });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new JsonTextError("JSON として読めません", { cause });
  }
  const duplicate = duplicateMember(text);
  if (duplicate != null)
    throw new JsonTextError(`メンバー名が重複しています: ${duplicate}`);
  return value;
}

/** 文字列の直後に `:` が続くか(続けばメンバー名) */
const MEMBER_COLON = /[ \t\n\r]*:/y;

/** 位置 start の `"` から始まる文字列の、閉じる `"` の位置 */
function stringEnd(text: string, start: number): number {
  let j = start + 1;
  while (text.charAt(j) !== '"') j += text.charAt(j) === "\\" ? 2 : 1;
  return j;
}

/**
 * 同じオブジェクトの中で重複したメンバー名を 1 つ返す(無ければ null)。
 * text は JSON.parse を通ったもの。文字列の外の `{` `[` だけで入れ子を追い、
 * 後ろに `:` が続く文字列をメンバー名とみなす。名前はエスケープを解いて比べる
 */
function duplicateMember(text: string): string | null {
  // オブジェクトはメンバー名の集合、配列は null
  const stack: (Set<string> | null)[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "{") stack.push(new Set());
    else if (c === "[") stack.push(null);
    else if (c === "}" || c === "]") stack.pop();
    if (c !== '"') continue;
    const end = stringEnd(text, i);
    MEMBER_COLON.lastIndex = end + 1;
    const names = stack.at(-1);
    if (names && MEMBER_COLON.test(text)) {
      const name = JSON.parse(text.slice(i, end + 1)) as string;
      if (names.has(name)) return name;
      names.add(name);
    }
    i = end;
  }
  return null;
}
