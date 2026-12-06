/**
 * 文書が参照するリソースの列挙と形式。
 * 文書のリソースの参照はすべて配信物の中のリソースを指す(Coemic Document 1.0 の 3.6)。
 * コンテナの `resources` の網羅性の判定がこの列挙に依る
 */
import { type CoemicDocument, documentPaths } from "./document.ts";

export type ResourceKind = "image" | "audio";

export interface ResourceReference {
  /** 文書に書かれた参照文字列そのもの(解決も正規化もしない) */
  ref: string;
  kind: ResourceKind;
  /** 最初に参照している文書内の位置(例: `pages[0].image.src`) */
  at: string;
}

/**
 * 文書が参照する画像と音声の形式のメディア型(Coemic Document 1.0 の 3.7)
 */
export const RESOURCE_MEDIA_TYPES: Readonly<
  Record<ResourceKind, readonly string[]>
> = {
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/mp4", "audio/wav"],
};

/**
 * メディア型がその種類のリソースの形式(3.7)か。
 * メディア型の大文字と小文字は区別せず、`;` 以降のパラメータは無視する
 */
export function isResourceMediaType(kind: ResourceKind, type: string): boolean {
  const essence = (type.split(";", 1)[0] ?? "").trim().toLowerCase();
  return RESOURCE_MEDIA_TYPES[kind].includes(essence);
}

/**
 * 文書が参照するリソースを、登場順に重複なく列挙する。
 * 同じ文字列は同じリソース(Coemic Document 3.6)なので文字列で重複を除く。
 * 順序は面ごとにサムネイル → 原寸の画像、そのあと音声。音声はタイムラインごとにミックス → トラックの順。
 * コンテナで推奨される格納順(Coemic Container 1.0 の 5.2)と異なり、表紙のサムネイルを先頭へ移さない
 */
export function documentResources(doc: CoemicDocument): ResourceReference[] {
  const seen = new Set<string>();
  const out: ResourceReference[] = [];
  for (const r of documentPaths(doc)) {
    if (seen.has(r.ref)) continue;
    seen.add(r.ref);
    out.push(r);
  }
  return out;
}
