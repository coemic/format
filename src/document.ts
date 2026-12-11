/**
 * Coemic Document 1.0 の型と検証。
 * 規範は document/1.0/spec.md。この実装は仕様に従う。
 *
 * 検証は2段に分かれる(2.5・2.6)。
 * - `readDocument`: リーディングシステムが読み込みを中止する範囲。メジャーバージョンと JSON Schema だけを見る
 * - `validateDocument`: 検証ツールの範囲。上に加えて、JSON Schema が表さない文書の要件を検査し、警告も返す
 *
 * zod のスキーマ(`documentSchema`)は JSON Schema に書き出せる制約だけで作る。refine を使うときは、
 * 同じ意味を `.meta()` で JSON Schema に書く。2つの範囲を一致させるため
 */
import * as z from "zod";
import { checkShape } from "./shape.ts";

// ---- 型 ----

export type Direction = "rtl" | "ltr" | "ttb";

/** 仕様外のデータを置く入れ物。どのオブジェクトにも置ける */
export type Extras = Record<string, unknown>;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  extras?: Extras;
}

export interface Span {
  start: number;
  duration: number;
}

export interface Tile {
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  extras?: Extras;
}

/** 画像(5.5)。1ページの面・連結面のページ・連続表示の面が持つ */
export interface FaceImage {
  width: number;
  height: number;
  src?: string;
  tiles?: Tile[];
  thumbnail?: string;
  extras?: Extras;
}

/** 文字の断片。注記が無ければ裸の文字列で書く */
export type Run = string | RunSpan;

/** 注記の付いた文字の断片 */
export interface RunSpan {
  text: string;
  /** この断片に振られたルビ */
  ruby?: string;
  /**
   * この断片の各文字に振られている圏点の記号(1文字)。
   * 描かれている記号そのものを入れる(`"・"` `"◎"` `"○"` など)。
   * 圏点は断片の文字ごとに1つ付くので、個数は断片の長さから決まる。
   * CSS `text-emphasis-style` の `<string>` 値としてそのまま使える
   */
  emphasis?: string;
  extras?: Extras;
}

/** 断片に描かれている文字(裸の文字列でも `RunSpan` でも同じように取る) */
export const runText = (run: Run): string =>
  typeof run === "string" ? run : run.text;

export interface TextArea {
  id: string;
  /** 面全体の正規化座標 */
  rect: Rect;
  /** SVG の path data。座標は面全体の正規化座標 */
  shape?: string;
  text?: string;
  runs?: Run[];
  from?: string;
  /** この文字が書かれている区画(同じ面の regions[].id) */
  in?: string[];
  extras?: Extras;
}

/**
 * 面の上で区切られている範囲(コマの範囲・フキダシの範囲)。
 * 範囲だけを表し、中に描かれている絵や文字は含まない
 */
export interface Region {
  id: string;
  /** 区切りの種類。値を拡張できる(定義済み: panel / balloon) */
  kind: string;
  rect: Rect;
  shape?: string;
  extras?: Extras;
}

/** 3種類の面に共通のメンバー(5.1) */
interface FaceMembers {
  id: string;
  textAreas?: TextArea[];
  regions?: Region[];
  extras?: Extras;
}

/** 1ページの面(5.2) */
export interface SinglePageFace extends FaceMembers {
  image: FaceImage;
  /** 見開き表示での組み方。値を拡張できる(定義済み: auto / single) */
  layout?: string;
  role?: string;
  spread?: undefined;
}

/** 連結面のページ(5.3.1) */
export interface LinkedFacePage {
  id: string;
  image: FaceImage;
  /** 無ければ面の role */
  role?: string;
  extras?: Extras;
}

/**
 * 連結面(5.3)。作者が1つの絵として作った2ページ以上をつないだ面。
 * `spread` は読む順。面の大きさとページの位置は `linkedFaceLayout` で求める
 */
export interface LinkedFace extends FaceMembers {
  spread: LinkedFacePage[];
  /** 連結の向き。無ければ文書の direction */
  direction?: Direction;
  role?: string;
  image?: undefined;
}

/** `pages` の要素 */
export type PageFace = SinglePageFace | LinkedFace;

/** 連続表示の面(5.4) */
export interface ContinuousFace extends FaceMembers {
  image: FaceImage;
}

export type Face = PageFace | ContinuousFace;

export interface Entity {
  id: string;
  label: string;
  kind?: string;
  extras?: Extras;
}

export interface Credit {
  role: string;
  name: string;
  for?: string[];
  extras?: Extras;
}

export interface PathLevel {
  position?: number;
  label?: string;
  extras?: Extras;
}

export interface PartOf {
  identifier?: string;
  title: string;
  path?: PathLevel[];
  extras?: Extras;
}

export interface Mix {
  id: string;
  label?: string;
  src: string;
  default?: boolean;
  tracks?: string[];
  extras?: Extras;
}

/** 音声の役割ごとの区分。`src` を持つトラックがステムにあたり、ミキシングに使える */
export interface Track {
  id: string;
  label?: string;
  src?: string;
  extras?: Extras;
}

export interface Cue {
  id: string;
  start: number;
  duration: number;
  targets?: string[];
  text?: string;
  from?: string;
  track?: string;
  extras?: Extras;
}

export interface Audio {
  mixes: Mix[];
  tracks?: Track[];
  extras?: Extras;
}

/** 連続表示の面の中の位置。連続表示の文書のビューはこの形で書く */
export interface ViewOffset {
  /** 読み軸上の位置。0 が読み始めの端、1 が読み終わりの端 */
  offset: number;
  extras?: Extras;
}

/**
 * ビューが指す先。ページ送りの文書では1ページの面か連結面のページの識別子、
 * 連続表示の文書では面の中の位置
 */
export type ViewAt = string | ViewOffset;

/**
 * ビューの区間に見せる、面の中の範囲。`regions` と `rect` の少なくとも一方を持つ。
 * 範囲は `rect` があれば `rect`、無ければ `regions` の区画の外接矩形(`focusRect`)
 */
export interface ViewFocus {
  /** 見せる区画(`at` が指す面の regions[].id) */
  regions?: string[];
  /** 見せる範囲。面全体の正規化座標(ページの境目をまたいでよい) */
  rect?: Rect;
  extras?: Extras;
}

/**
 * その時刻に表示している面。長さを持たない。区間は次のビューの start まで、
 * 最後のビューでは timeline の duration まで
 */
export interface View {
  start: number;
  at: ViewAt;
  /** 面の中の見せる範囲。無ければ面全体 */
  focus?: ViewFocus;
  extras?: Extras;
}

/** 1本の時間軸と、その上に置かれるビュー・キュー・音声 */
export interface Timeline {
  id: string;
  label?: string;
  default?: boolean;
  /** このタイムラインの音声の言語。無ければ最上位の language */
  language?: string;
  duration: number;
  views: View[];
  cues?: Cue[];
  audio?: Audio;
  extras?: Extras;
}

interface DocumentMembers {
  coemicDocument: string;
  title: string;
  language: string;
  direction: Direction;
  description?: string;
  identifier?: string;
  modified?: string;
  partOf?: PartOf;
  credits?: Credit[];
  rights?: string[];
  entities?: Entity[];
  timelines?: Timeline[];
  extras?: Extras;
}

/** ページ送りの文書。ビューの `at` は面かページの識別子 */
export interface PagedDocument extends DocumentMembers {
  pages: PageFace[];
  continuous?: undefined;
}

/** 連続表示の文書。ビューの `at` は `{ offset }` */
export interface ContinuousDocument extends DocumentMembers {
  continuous: ContinuousFace;
  pages?: undefined;
}

/** 最上位は `pages` か `continuous` のどちらか一方だけを持つ */
export type CoemicDocument = PagedDocument | ContinuousDocument;

// ---- 定数 ----

/** この実装が従う仕様のバージョン */
export const DOCUMENT_VERSION = "1.0";
/** この実装が受け付けるメジャーバージョン */
export const DOCUMENT_MAJOR = 1;

export const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** 複合識別子 `<面の id>.<文字領域の id>`(3.4) */
const COMPOSITE_ID_PATTERN =
  /^[A-Za-z_][A-Za-z0-9_-]*\.[A-Za-z_][A-Za-z0-9_-]*$/;
/** リソースの参照(型 `path`。3.6) */
export const PATH_PATTERN =
  /^[a-z0-9_-]+(\.[a-z0-9_-]+)*(\/[a-z0-9_-]+(\.[a-z0-9_-]+)*)*$/;
/** `"<メジャー>.<マイナー>"`。どちらも先頭に 0 を付けない 10 進の数字(3.2) */
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** 大文字と小文字を区別しない語の正規表現(JSON Schema の pattern はフラグを持てないので文字クラスで書く) */
const anyCase = (word: string): string =>
  word.replace(/[a-z]/g, (c) => `[${c.toUpperCase()}${c}]`);

/**
 * BCP 47(RFC 5646)の Language-Tag の構文。langtag・privateuse・grandfathered の 3 つ。
 * 部分タグの登録の有無は見ない(構文だけ)。grandfathered のうち langtag の形に収まるものは langtag で通る
 */
const LANGUAGE_PATTERN = new RegExp(
  "^(?:" +
    // langtag: language(extlang 3 つまで、または 4〜8 文字)・script・region・variant・extension・privateuse
    String.raw`(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}|[A-Za-z]{4,8})(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?` +
    String.raw`(?:-(?:[A-Za-z\d]{5,8}|\d[A-Za-z\d]{3}))*(?:-[A-WYZa-wyz\d](?:-[A-Za-z\d]{2,8})+)*(?:-[Xx](?:-[A-Za-z\d]{1,8})+)?` +
    String.raw`|[Xx](?:-[A-Za-z\d]{1,8})+|` +
    [
      "en-gb-oed",
      ...[
        "ami",
        "bnn",
        "default",
        "enochian",
        "hak",
        "klingon",
        "lux",
        "mingo",
        "navajo",
        "pwn",
        "tao",
        "tay",
        "tsu",
      ].map((t) => `i-${t}`),
      "sgn-be-fr",
      "sgn-be-nl",
      "sgn-ch-de",
    ]
      .map(anyCase)
      .join("|") +
    ")$",
);
const MODIFIED_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?[Zz]$/;

/** RFC 3339 の UTC の date-time として実在する日時か(秒は閏秒の 60 まで) */
function isUtcDateTime(text: string): boolean {
  const m = MODIFIED_PATTERN.exec(text);
  if (!m) return false;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const lastDay = new Date(0);
  lastDay.setUTCFullYear(year, month, 0);
  const daysInMonth = lastDay.getUTCDate();
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 60
  );
}

/** 拡張書記素クラスタの数(UAX #29)。分割器は使うときに作る(文書の検証だけで要る) */
let graphemes: Intl.Segmenter | undefined;
const graphemeCount = (text: string): number => {
  graphemes ??= new Intl.Segmenter("und", { granularity: "grapheme" });
  return [...graphemes.segment(text)].length;
};

/** rect と shape の外接矩形の差の許容値(面のピクセル。6.2) */
export const SHAPE_BOUNDS_TOLERANCE_PX = 1;

/** 画像1ファイルの幅と高さの推奨の上限(ピクセル。3.7) */
export const IMAGE_SIDE_LIMIT = 4096;

/** Windows で予約されているファイル名(拡張子を除いた部分で比べる)。検証ツールの警告に使う(3.6) */
const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  ...Array.from({ length: 10 }, (_, i) => `com${i}`),
  ...Array.from({ length: 10 }, (_, i) => `lpt${i}`),
]);

export const DIRECTIONS = ["rtl", "ltr", "ttb"] as const;
export const LAYOUT_VOCABULARY = ["auto", "single"] as const;
export const REGION_KIND_VOCABULARY = ["panel", "balloon"] as const;

export const PAGE_ROLE_VOCABULARY = [
  "cover",
  "back-cover",
  "story",
  "insert",
  "ad",
] as const;
export const CREDIT_ROLE_VOCABULARY = [
  "author",
  "art",
  "voice",
  "narrator",
  "music",
  "sound",
  "translator",
  "editor",
  "publisher",
  "distributor",
  "producer",
] as const;
export const ENTITY_KIND_VOCABULARY = [
  "character",
  "narrator",
  "group",
  "object",
  "environment",
] as const;

/** 任意の機能の識別子(2.3) */
export const OPTIONAL_FEATURES = [
  "focus",
  "timeline-switching",
  "track-mixing",
  "shape",
  "attribution",
  "part-of",
  "cue-highlight",
  "multi-page-display",
] as const;
export type OptionalFeature = (typeof OPTIONAL_FEATURES)[number];

// ---- zod スキーマ(JSON Schema と同じ範囲) ----

const extras = z.record(z.string(), z.unknown()).optional();
const id = z.string().regex(ID_PATTERN, "識別子の形式に合いません");
const resourcePath = z
  .string()
  .regex(PATH_PATTERN, "リソースの参照の形式に合いません");
const unit = z.number().min(0).max(1);
/** その形では書けないメンバー(排他のメンバーの片方) */
const excluded = (message: string) => z.never({ error: message }).optional();
const pixels = z.number().int().min(1);
const offsetPixels = z.number().int().min(0);

const rectSchema = z.looseObject({
  x: unit,
  y: unit,
  w: unit,
  h: unit,
  extras,
});

/** 時間(ミリ秒・整数) */
const time = z.number().int().min(0);

/** メンバーのどれか1つ以上を必須にする(JSON Schema の anyOf / required と同じ意味) */
function requireOneOf<T extends z.ZodType>(
  schema: T,
  names: readonly string[],
  message: string,
): T {
  return schema
    .refine(
      (v) => names.some((n) => (v as Record<string, unknown>)[n] !== undefined),
      { message },
    )
    .meta({ anyOf: names.map((n) => ({ required: [n] })) });
}

const tileSchema = z.looseObject({
  src: resourcePath,
  x: offsetPixels,
  y: offsetPixels,
  width: pixels,
  height: pixels,
  extras,
});

const imageSchema = requireOneOf(
  z.looseObject({
    width: pixels,
    height: pixels,
    src: resourcePath.optional(),
    tiles: z.array(tileSchema).optional(),
    thumbnail: resourcePath.optional(),
    extras,
  }),
  ["src", "tiles"],
  "画像には src か tiles の少なくとも一方が必要です",
);

const runSchema = z.union([
  z.string(),
  z.looseObject({
    text: z.string(),
    ruby: z.string().optional(),
    emphasis: z.string().optional(),
    extras,
  }),
]);

const textAreaSchema = z
  .looseObject({
    id,
    rect: rectSchema,
    shape: z.string().optional(),
    text: z.string().optional(),
    runs: z.array(runSchema).optional(),
    from: id.optional(),
    in: z.array(id).min(1).optional(),
    extras,
  })
  .refine((a) => a.runs === undefined || a.text !== undefined, {
    message: "runs があるときは text も必要です",
  })
  .meta({ dependentRequired: { runs: ["text"] } });

const regionSchema = z.looseObject({
  id,
  kind: z.string().min(1),
  rect: rectSchema,
  shape: z.string().optional(),
  extras,
});

const faceMembers = {
  id,
  textAreas: z.array(textAreaSchema).optional(),
  regions: z.array(regionSchema).optional(),
  extras,
};

const singlePageFaceSchema = z.looseObject({
  ...faceMembers,
  image: imageSchema,
  layout: z.string().optional(),
  role: z.string().optional(),
  spread: excluded("1つの面には image と spread の一方だけを書けます"),
});

const linkedFacePageSchema = z.looseObject({
  id,
  image: imageSchema,
  role: z.string().optional(),
  extras,
});

const linkedFaceSchema = z.looseObject({
  ...faceMembers,
  spread: z.array(linkedFacePageSchema).min(2),
  direction: z.enum(DIRECTIONS).optional(),
  role: z.string().optional(),
  image: excluded("1つの面には image と spread の一方だけを書けます"),
});

/** `pages` の要素。`spread` を持てば連結面、持たなければ1ページの面 */
const pageFaceSchema = z.union([singlePageFaceSchema, linkedFaceSchema]);

const continuousFaceSchema = z.looseObject({
  ...faceMembers,
  image: imageSchema,
});

const entitySchema = z.looseObject({
  id,
  label: z.string(),
  kind: z.string().optional(),
  extras,
});

const creditSchema = z.looseObject({
  role: z.string().min(1),
  name: z.string().min(1),
  for: z.array(id).min(1).optional(),
  extras,
});

const pathLevelSchema = requireOneOf(
  z.looseObject({
    position: z.number().optional(),
    label: z.string().optional(),
    extras,
  }),
  ["position", "label"],
  "path の各階層は position か label の少なくとも一方が必要です",
);

const partOfSchema = z.looseObject({
  identifier: z.string().min(1).optional(),
  title: z.string().min(1),
  path: z.array(pathLevelSchema).optional(),
  extras,
});

const mixSchema = z.looseObject({
  id,
  label: z.string().optional(),
  src: resourcePath,
  default: z.boolean().optional(),
  tracks: z.array(id).min(1).optional(),
  extras,
});

const trackSchema = z.looseObject({
  id,
  label: z.string().optional(),
  src: resourcePath.optional(),
  extras,
});

const audioSchema = z.looseObject({
  mixes: z.array(mixSchema).min(1),
  tracks: z.array(trackSchema).optional(),
  extras,
});

const cueSchema = z.looseObject({
  id,
  start: time,
  duration: time,
  targets: z
    .array(
      z.string().regex(COMPOSITE_ID_PATTERN, "複合識別子の形式に合いません"),
    )
    .min(1)
    .optional(),
  text: z.string().optional(),
  from: id.optional(),
  track: id.optional(),
  extras,
});

const focusSchema = requireOneOf(
  z.looseObject({
    regions: z.array(id).min(1).optional(),
    rect: z
      .looseObject({
        x: unit,
        y: unit,
        w: z.number().gt(0).max(1),
        h: z.number().gt(0).max(1),
        extras,
      })
      .optional(),
    extras,
  }),
  ["regions", "rect"],
  "focus には regions か rect の少なくとも一方が必要です",
);

const viewOffsetSchema = z.looseObject({ offset: unit, extras });

/** タイムライン。ビューの `at` の形は文書の種類で決まる */
function timelineSchema(at: z.ZodType) {
  return z.looseObject({
    id,
    label: z.string().optional(),
    default: z.boolean().optional(),
    language: z
      .string()
      .regex(LANGUAGE_PATTERN, "BCP 47 の言語タグの形式に合いません")
      .optional(),
    duration: z.number().int().min(1),
    views: z
      .array(
        z.looseObject({
          start: time,
          at,
          focus: focusSchema.optional(),
          extras,
        }),
      )
      .min(1),
    cues: z.array(cueSchema).optional(),
    audio: audioSchema.optional(),
    extras,
  });
}

const documentMembers = {
  coemicDocument: z.string().regex(VERSION_PATTERN),
  title: z.string().min(1),
  language: z
    .string()
    .regex(LANGUAGE_PATTERN, "BCP 47 の言語タグの形式に合いません"),
  direction: z.enum(DIRECTIONS),
  description: z.string().optional(),
  identifier: z.string().min(1).optional(),
  modified: z
    .string()
    .regex(MODIFIED_PATTERN, "RFC 3339 の UTC 日時の形式に合いません")
    .optional(),
  partOf: partOfSchema.optional(),
  credits: z.array(creditSchema).optional(),
  rights: z.array(z.string()).optional(),
  entities: z.array(entitySchema).optional(),
  extras,
};

/** ページ送りの文書 */
export const pagedDocumentSchema = z.looseObject({
  ...documentMembers,
  pages: z.array(pageFaceSchema).min(1),
  continuous: excluded("文書には pages と continuous の一方だけを書けます"),
  timelines: z.array(timelineSchema(id)).min(1).optional(),
});

/** 連続表示の文書 */
export const continuousDocumentSchema = z.looseObject({
  ...documentMembers,
  continuous: continuousFaceSchema,
  pages: excluded("文書には pages と continuous の一方だけを書けます"),
  timelines: z.array(timelineSchema(viewOffsetSchema)).min(1).optional(),
});

/**
 * Coemic Document 1.0 の JSON Schema と同じ範囲のスキーマ。
 * 2つの形は `pages` と `continuous` の有無で排他になる
 */
export const documentSchema = z.union([
  pagedDocumentSchema,
  continuousDocumentSchema,
]);

// ---- 読み込みと検証 ----

export interface DocumentIssue {
  /** 問題の位置(例: `pages[2].textAreas[0].rect`) */
  path: string;
  message: string;
}

export class DocumentError extends Error {
  readonly issues: DocumentIssue[];
  constructor(message: string, issues: DocumentIssue[]) {
    super(message);
    this.name = "DocumentError";
    this.issues = issues;
  }
}

/** `readDocument` の結果。不合格ならリーディングシステムは読み込みを中止する(2.6) */
export type ReadResult =
  | { ok: true; document: CoemicDocument }
  | { ok: false; issues: DocumentIssue[] };

/** `validateDocument` の結果。issues はエラー、warnings は警告(2.5) */
export type ValidationResult =
  | { ok: true; document: CoemicDocument; warnings: DocumentIssue[] }
  | { ok: false; issues: DocumentIssue[]; warnings: DocumentIssue[] };

type ZodIssue = z.core.$ZodIssue;

const pathText = (segments: readonly PropertyKey[]): string =>
  segments
    .map((p, i) =>
      typeof p === "number" ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`,
    )
    .join("");

/**
 * union の選択肢のうち、入力に合わせて読むべきもの。`never` のメンバー(その形では書けないメンバー)を
 * 持ち込んだ選択肢と、型そのものが違う選択肢を後ろにし、残りは問題の少ないものを採る
 */
function unionBranch(branches: ZodIssue[][]): ZodIssue[] {
  const score = (issues: ZodIssue[]) => {
    const mismatched = issues.some(
      (i) =>
        i.code === "invalid_type" &&
        (i.expected === "never" || i.path.length === 0),
    );
    return (mismatched ? 1e6 : 0) + issues.length;
  };
  return [...branches].sort((a, b) => score(a) - score(b))[0] ?? [];
}

function flattenIssues(
  issues: readonly ZodIssue[],
  base: PropertyKey[] = [],
): DocumentIssue[] {
  return issues.flatMap((i) => {
    const at = [...base, ...i.path];
    if (i.code === "invalid_union" && i.errors.length > 0)
      return flattenIssues(unionBranch(i.errors), at);
    return [{ path: pathText(at), message: i.message }];
  });
}

/** 形式の宣言(coemicDocument)を見て、この実装が扱える文書かを調べる */
export function readDocumentVersion(
  data: unknown,
): { major: number; minor: number } | null {
  if (typeof data !== "object" || data === null) return null;
  const v = (data as { coemicDocument?: unknown }).coemicDocument;
  if (typeof v !== "string") return null;
  const m = VERSION_PATTERN.exec(v);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]) };
}

/**
 * リーディングシステムが文書を読み込む(2.6)。メジャーバージョンと JSON Schema への適合だけを見る。
 * JSON の構文とメンバー名の重複は `parseJsonText` が見る。
 * ほかの要件の違反は見ない(違反したときのリーディングシステムの扱いは定められていない)
 */
export function readDocument(data: unknown): ReadResult {
  const version = readDocumentVersion(data);
  if (version == null) {
    return {
      ok: false,
      issues: [
        {
          path: "coemicDocument",
          message: "形式の宣言(coemicDocument)がありません",
        },
      ],
    };
  }
  if (version.major !== DOCUMENT_MAJOR) {
    return {
      ok: false,
      issues: [
        {
          path: "coemicDocument",
          message: `対応していないバージョンです: ${version.major}.${version.minor}`,
        },
      ],
    };
  }
  // union の2つの形は continuous の有無で排他なので、読む形を先に決めて問題を分かりやすくする
  const schema =
    (data as { continuous?: unknown }).continuous !== undefined
      ? continuousDocumentSchema
      : pagedDocumentSchema;
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    return { ok: false, issues: flattenIssues(parsed.error.issues) };
  return { ok: true, document: parsed.data as CoemicDocument };
}

/**
 * 文書を検証する(2.5)。`readDocument` に加えて、JSON Schema が表さない要件を検査し、
 * 警告も返す。メンバー名の重複は `parseJsonText` が検出する
 */
export function validateDocument(data: unknown): ValidationResult {
  const read = readDocument(data);
  if (!read.ok) return { ok: false, issues: read.issues, warnings: [] };
  const { issues, warnings } = checkDocument(read.document);
  if (issues.length > 0) return { ok: false, issues, warnings };
  return { ok: true, document: read.document, warnings };
}

/** 文書を検証して返す。不適合なら DocumentError を投げる */
export function parseDocument(data: unknown): CoemicDocument {
  const result = validateDocument(data);
  if (!result.ok) {
    const summary = result.issues
      .slice(0, 5)
      .map((i) => `${i.path || "(root)"}: ${i.message}`)
      .join(" / ");
    throw new DocumentError(
      `Coemic Document が不正です: ${summary}`,
      result.issues,
    );
  }
  return result.document;
}

// ---- JSON Schema が表さない要件の検査 ----

/** 文書の中の面と、その位置(問題の位置の表示に使う) */
interface FaceEntry {
  face: Face;
  path: string;
}

function faceEntries(doc: CoemicDocument): FaceEntry[] {
  return doc.continuous
    ? [{ face: doc.continuous, path: "continuous" }]
    : doc.pages.map((face, i) => ({ face, path: `pages[${i}]` }));
}

function checkUnique(
  items: readonly { id: string }[],
  path: string,
  issues: DocumentIssue[],
): void {
  const seen = new Set<string>();
  for (const [i, item] of items.entries()) {
    if (seen.has(item.id))
      issues.push({
        path: `${path}[${i}].id`,
        message: `識別子が重複しています: ${item.id}`,
      });
    seen.add(item.id);
  }
}

/**
 * タイルが画像を過不足なく覆っているか(隙間・重なり・はみ出しがないか)を検査する。
 * 重なりは最初の 1 組だけを報告する(組の数だけ報告すると、タイルの多い不正な入力でエラーが膨らむ)。
 * 面積は誤差なく比べる
 */
function checkTiles(
  image: FaceImage,
  path: string,
  issues: DocumentIssue[],
): void {
  const tiles = image.tiles;
  if (!tiles) return;
  let area = 0n;
  let overlapFound = false;
  for (const [i, t] of tiles.entries()) {
    if (t.x + t.width > image.width || t.y + t.height > image.height) {
      issues.push({
        path: `${path}.tiles[${i}]`,
        message: "タイルが画像からはみ出しています",
      });
    }
    for (let j = 0; j < i && !overlapFound; j++) {
      const u = tiles[j]!;
      const overlap =
        t.x < u.x + u.width &&
        u.x < t.x + t.width &&
        t.y < u.y + u.height &&
        u.y < t.y + t.height;
      if (overlap) {
        overlapFound = true;
        issues.push({
          path: `${path}.tiles[${i}]`,
          message: `タイルが tiles[${j}] と重なっています`,
        });
      }
    }
    area += BigInt(t.width) * BigInt(t.height);
  }
  if (area !== BigInt(image.width) * BigInt(image.height)) {
    issues.push({
      path: `${path}.tiles`,
      message: "タイルが画像を過不足なく覆っていません",
    });
  }
}

/**
 * `shape` を検査する(6.3)。文法に従い、塗る範囲が空でなく、`rect` がその外接矩形と
 * 面のピクセルで許容差の内で一致すること(6.2)
 */
function checkShapeOf(
  item: { rect: Rect; shape?: string },
  size: { width: number; height: number },
  path: string,
  issues: DocumentIssue[],
): void {
  if (item.shape == null) return;
  const r = checkShape(item.shape);
  if (!r.ok) {
    issues.push({ path: `${path}.shape`, message: r.message });
    return;
  }
  const b = r.bounds;
  const { rect } = item;
  // 10 進で書かれた座標の差を px に直すと、ちょうど 1 px でも浮動小数点数ではわずかに超える
  const near = (a: number, c: number, scale: number) =>
    Math.abs(a - c) * scale <= SHAPE_BOUNDS_TOLERANCE_PX + 1e-9;
  if (
    !(
      near(rect.x, b.x, size.width) &&
      near(rect.y, b.y, size.height) &&
      near(rect.x + rect.w, b.x + b.w, size.width) &&
      near(rect.y + rect.h, b.y + b.h, size.height)
    )
  ) {
    issues.push({
      path: `${path}.rect`,
      message: `rect が shape の外接矩形(x ${b.x}・y ${b.y}・w ${b.w}・h ${b.h})と合いません`,
    });
  }
}

/** 文字領域と区画を検査する(5.8・6)。座標の基準は面の大きさ */
function checkFaceContents(
  face: Face,
  size: { width: number; height: number },
  ppath: string,
  entityIds: Set<string>,
  issues: DocumentIssue[],
): void {
  // 文字領域と区画は面の中で1つの名前空間(3.4)
  checkUnique(face.textAreas ?? [], `${ppath}.textAreas`, issues);
  checkUnique(face.regions ?? [], `${ppath}.regions`, issues);
  const areaIds = new Set((face.textAreas ?? []).map((a) => a.id));
  for (const [ri, region] of (face.regions ?? []).entries()) {
    if (areaIds.has(region.id)) {
      issues.push({
        path: `${ppath}.regions[${ri}].id`,
        message: `同じ面の文字領域と識別子が重複しています: ${region.id}`,
      });
    }
    checkShapeOf(region, size, `${ppath}.regions[${ri}]`, issues);
  }
  const regionKind = new Map((face.regions ?? []).map((r) => [r.id, r.kind]));
  /** 区画 id → それを最初に参照した文字領域の読み順(6.6 の並び順の検査) */
  const firstRef = new Map<string, number>();
  for (const [ti, area] of (face.textAreas ?? []).entries()) {
    const apath = `${ppath}.textAreas[${ti}]`;
    if (area.from != null && !entityIds.has(area.from))
      issues.push({
        path: `${apath}.from`,
        message: `存在しないエンティティを指しています: ${area.from}`,
      });
    for (const [ii, ref] of (area.in ?? []).entries()) {
      if (!regionKind.has(ref)) {
        issues.push({
          path: `${apath}.in[${ii}]`,
          message: `同じ面に存在しない区画を指しています: ${ref}`,
        });
      } else if (!firstRef.has(ref)) {
        firstRef.set(ref, ti);
      }
    }
    checkShapeOf(area, size, apath, issues);
    if (area.runs && area.text != null) {
      if (area.runs.map(runText).join("") !== area.text) {
        issues.push({
          path: `${apath}.runs`,
          message: "runs の text の連結が text と一致しません",
        });
      }
      // 圏点は断片の各文字に1つ付くので、記号は1文字(拡張書記素クラスタ 1 つ)でなければ意味が決まらない
      for (const [ri, run] of area.runs.entries()) {
        if (typeof run === "string" || run.emphasis == null) continue;
        if (graphemeCount(run.emphasis) !== 1) {
          issues.push({
            path: `${apath}.runs[${ri}].emphasis`,
            message: "圏点の記号は1文字でなければなりません",
          });
        }
      }
    }
  }
  // 6.6: 同じ kind の区画は、最初に参照した文字領域の読み順と同じ順序で並ぶ
  const seen = new Map<string, { index: number; at: number }>();
  for (const [ri, region] of (face.regions ?? []).entries()) {
    const at = firstRef.get(region.id);
    if (at == null) continue;
    const prev = seen.get(region.kind);
    if (prev != null && prev.at > at) {
      issues.push({
        path: `${ppath}.regions[${ri}]`,
        message: `区画の並び順が文字領域の読み順と食い違っています(${face.regions![prev.index]!.id} より先に読まれます)`,
      });
    }
    seen.set(region.kind, { index: ri, at });
  }
}

/** 連結面のページの、連結の向きと直交する辺の長さが等しいか(5.3) */
function checkLinkedFace(
  face: LinkedFace,
  documentDirection: Direction,
  ppath: string,
  issues: DocumentIssue[],
): void {
  const direction = face.direction ?? documentDirection;
  const edge = direction === "ttb" ? "width" : "height";
  const first = face.spread[0]?.image[edge];
  for (const [i, page] of face.spread.entries()) {
    if (page.image[edge] !== first)
      issues.push({
        path: `${ppath}.spread[${i}].image.${edge}`,
        message: `連結面のページの ${edge} が揃っていません(spread[0] は ${first})`,
      });
  }
}

/** ビューの順序・被覆・参照を検査する(8.1) */
function checkViews(
  doc: CoemicDocument,
  timeline: Timeline,
  path: string,
  issues: DocumentIssue[],
): void {
  const targets = doc.pages ? viewTargets(doc.pages) : null;
  let prevStart = -1;
  let prevFace = -1;
  let prevOffset = 0;
  const covered = new Set<string>();
  for (const [vi, view] of timeline.views.entries()) {
    const vpath = `${path}.views[${vi}]`;
    if (vi === 0 && view.start !== 0) {
      issues.push({
        path: `${vpath}.start`,
        message: "先頭のビューの start は 0 でなければなりません",
      });
    }
    if (view.start <= prevStart) {
      issues.push({
        path: `${vpath}.start`,
        message:
          "ビューの start は直前のビューの start より大きくなければなりません",
      });
    }
    if (view.start >= timeline.duration) {
      issues.push({
        path: `${vpath}.start`,
        message: "ビューの start は duration より小さくなければなりません",
      });
    }
    prevStart = view.start;

    let face: Face | undefined;
    if (doc.continuous) {
      face = doc.continuous;
      const offset = typeof view.at === "string" ? 0 : view.at.offset;
      if (offset < prevOffset)
        issues.push({
          path: `${vpath}.at`,
          message: "ビューの offset が前へ戻っています",
        });
      prevOffset = offset;
    } else if (targets && typeof view.at === "string") {
      const target = targets.get(view.at);
      if (target == null) {
        const linked = doc.pages.find(
          (f) => isLinkedFace(f) && f.id === view.at,
        );
        issues.push({
          path: `${vpath}.at`,
          message: linked
            ? `連結面はページの識別子で指さなければなりません: ${view.at}`
            : `存在しない面を指しています: ${view.at}`,
        });
        continue;
      }
      face = doc.pages[target.face];
      covered.add(view.at);
      if (target.face < prevFace) {
        issues.push({
          path: `${vpath}.at`,
          message: "ビューが指す面が pages の順より前へ戻っています",
        });
      }
      prevFace = target.face;
    }
    if (view.focus && face) {
      const regionIds = new Set((face.regions ?? []).map((r) => r.id));
      for (const [ri, ref] of (view.focus.regions ?? []).entries()) {
        if (!regionIds.has(ref)) {
          issues.push({
            path: `${vpath}.focus.regions[${ri}]`,
            message: `ビューの面に存在しない区画を指しています: ${ref}`,
          });
        }
      }
    }
  }
  if (!targets) return;
  const missing = [...targets.keys()].filter((key) => !covered.has(key));
  if (missing.length > 0) {
    issues.push({
      path: `${path}.views`,
      message: `どのビューからも指されていない面かページがあります: ${missing.join(", ")}`,
    });
  }
}

/** 音声のミックスとトラックを検査する(7.2) */
function checkAudio(audio: Audio, path: string, issues: DocumentIssue[]): void {
  checkUnique(audio.mixes, `${path}.mixes`, issues);
  checkUnique(audio.tracks ?? [], `${path}.tracks`, issues);
  const trackIds = new Set((audio.tracks ?? []).map((t) => t.id));
  if (audio.mixes.filter((m) => m.default === true).length > 1) {
    issues.push({
      path: `${path}.mixes`,
      message: "default: true のミックスを2つ以上書くことはできません",
    });
  }
  for (const [mi, m] of audio.mixes.entries()) {
    for (const [i, ref] of (m.tracks ?? []).entries()) {
      if (!trackIds.has(ref)) {
        issues.push({
          path: `${path}.mixes[${mi}].tracks[${i}]`,
          message: `存在しないトラックを指しています: ${ref}`,
        });
      }
    }
  }
}

/** キューの終了位置と参照を検査する(8.2) */
function checkCues(
  timeline: Timeline,
  path: string,
  textAreaKeys: Set<string>,
  entityIds: Set<string>,
  issues: DocumentIssue[],
): void {
  const trackIds = new Set((timeline.audio?.tracks ?? []).map((t) => t.id));
  checkUnique(timeline.cues ?? [], `${path}.cues`, issues);
  for (const [ci, cue] of (timeline.cues ?? []).entries()) {
    const cpath = `${path}.cues[${ci}]`;
    if (cue.from != null && !entityIds.has(cue.from))
      issues.push({
        path: `${cpath}.from`,
        message: `存在しないエンティティを指しています: ${cue.from}`,
      });
    if (cue.duration > timeline.duration - cue.start) {
      issues.push({
        path: `${cpath}.duration`,
        message:
          "キューの終了位置(start + duration)はタイムラインの duration を超えられません",
      });
    }
    if (cue.track != null && !trackIds.has(cue.track)) {
      issues.push({
        path: `${cpath}.track`,
        message: `存在しないトラックを指しています: ${cue.track}`,
      });
    }
    for (const [ri, ref] of (cue.targets ?? []).entries()) {
      if (!textAreaKeys.has(ref)) {
        issues.push({
          path: `${cpath}.targets[${ri}]`,
          message: `存在しない文字領域を指しています: ${ref}`,
        });
      }
    }
  }
}

/** リソースの参照の警告(3.6): Windows の予約名と同じセグメント */
function checkPathWarnings(
  doc: CoemicDocument,
  warnings: DocumentIssue[],
): void {
  for (const { at, ref } of documentPaths(doc)) {
    const reserved = ref
      .split("/")
      .find((segment) => WINDOWS_RESERVED_NAMES.has(segment.split(".")[0]!));
    if (reserved)
      warnings.push({
        path: at,
        message: `Windows で予約されている名前を含みます: ${reserved}`,
      });
  }
}

/**
 * JSON Schema への適合を確かめた文書に対して、JSON Schema が表さない要件を検査する(2.5)。
 * issues は文書の要件の違反、warnings は検証ツールの警告
 */
export function checkDocument(doc: CoemicDocument): {
  issues: DocumentIssue[];
  warnings: DocumentIssue[];
} {
  const issues: DocumentIssue[] = [];
  const warnings: DocumentIssue[] = [];
  const entityIds = new Set((doc.entities ?? []).map((e) => e.id));

  if (doc.modified != null && !isUtcDateTime(doc.modified))
    issues.push({
      path: "modified",
      message: "RFC 3339 の UTC 日時ではありません",
    });
  checkUnique(doc.entities ?? [], "entities", issues);
  for (const [ci, c] of (doc.credits ?? []).entries()) {
    for (const [fi, ref] of (c.for ?? []).entries())
      if (!entityIds.has(ref))
        issues.push({
          path: `credits[${ci}].for[${fi}]`,
          message: `存在しないエンティティを指しています: ${ref}`,
        });
  }

  // 面の識別子と連結面のページの識別子は同じ名前空間(3.4)
  const faceIds = new Set<string>();
  const claim = (key: string, path: string) => {
    if (faceIds.has(key))
      issues.push({ path, message: `識別子が重複しています: ${key}` });
    faceIds.add(key);
  };
  const textAreaKeys = new Set<string>();
  for (const { face, path } of faceEntries(doc)) {
    claim(face.id, `${path}.id`);
    if (isLinkedFace(face)) {
      for (const [i, page] of face.spread.entries()) {
        claim(page.id, `${path}.spread[${i}].id`);
        checkTiles(page.image, `${path}.spread[${i}].image`, issues);
      }
      checkLinkedFace(face, doc.direction, path, issues);
    } else {
      checkTiles(face.image, `${path}.image`, issues);
    }
    checkFaceContents(
      face,
      faceSize(face, doc.direction),
      path,
      entityIds,
      issues,
    );
    for (const area of face.textAreas ?? [])
      textAreaKeys.add(`${face.id}.${area.id}`);
  }

  const timelines = doc.timelines ?? [];
  checkUnique(timelines, "timelines", issues);
  if (timelines.filter((t) => t.default === true).length > 1) {
    issues.push({
      path: "timelines",
      message: "default: true のタイムラインを2つ以上書くことはできません",
    });
  }
  for (const [ti, timeline] of timelines.entries()) {
    const tpath = `timelines[${ti}]`;
    checkViews(doc, timeline, tpath, issues);
    if (timeline.audio) checkAudio(timeline.audio, `${tpath}.audio`, issues);
    checkCues(timeline, tpath, textAreaKeys, entityIds, issues);
  }
  checkPathWarnings(doc, warnings);
  return { issues, warnings };
}

// ---- 導出規則 ----

/** 文書の面の列(ページ送りの文書なら pages、連続表示の文書なら連続表示の面だけ) */
export function documentFaces(doc: CoemicDocument): Face[] {
  return doc.continuous ? [doc.continuous] : doc.pages;
}

/**
 * 文書のページ数(5.1)。1ページの面は1ページ、連結面はページごとに1ページと数える。
 * 連続表示の文書はページを持たないので undefined
 */
export function pageCount(doc: CoemicDocument): number | undefined {
  if (doc.continuous) return undefined;
  return doc.pages.reduce(
    (n, face) => n + (isLinkedFace(face) ? face.spread.length : 1),
    0,
  );
}

/** 連結面か */
export const isLinkedFace = (face: Face): face is LinkedFace =>
  // JSON Schema に適合する文書では、連結面だけが image を持たず、ほかの面は必ず持つ。
  // spread は連続表示の面では未知のメンバー(無視するもの)になりうるので、判定に使わない
  face.image === undefined;

/** 連結面のページの、面の中での位置と大きさ(ピクセル) */
export interface LinkedFacePageBox {
  page: LinkedFacePage;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LinkedFaceLayout {
  /** 連結の向き(面の direction、無ければ文書の direction) */
  direction: Direction;
  /** 面の大きさ(ピクセル)。連結の向きに沿った辺は各ページの合計 */
  width: number;
  height: number;
  /** spread と同じ順(読む順) */
  pages: LinkedFacePageBox[];
}

/**
 * 連結面のページの並び(5.3)。先頭のページは rtl なら右端、ltr なら左端、ttb なら上端に来る。
 * 直交する辺が揃っていない文書(不適合)では、最も長いものを面の辺にする
 */
export function linkedFaceLayout(
  face: LinkedFace,
  documentDirection: Direction,
): LinkedFaceLayout {
  const direction = face.direction ?? documentDirection;
  const vertical = direction === "ttb";
  const along = face.spread.reduce(
    (sum, p) => sum + (vertical ? p.image.height : p.image.width),
    0,
  );
  const across = Math.max(
    ...face.spread.map((p) => (vertical ? p.image.width : p.image.height)),
  );
  let cursor = 0;
  const pages = face.spread.map((page) => {
    const { width, height } = page.image;
    // 読む順に cursor を進める。rtl だけは右端から左へ置く
    let x = 0;
    let y = 0;
    if (vertical) y = cursor;
    else if (direction === "rtl") x = along - cursor - width;
    else x = cursor;
    cursor += vertical ? height : width;
    return { page, x, y, width, height };
  });
  return vertical
    ? { direction, width: across, height: along, pages }
    : { direction, width: along, height: across, pages };
}

/** 面の大きさ(ピクセル)。正規化座標の基準(3.8) */
export function faceSize(
  face: Face,
  documentDirection: Direction,
): { width: number; height: number } {
  if (isLinkedFace(face)) {
    const { width, height } = linkedFaceLayout(face, documentDirection);
    return { width, height };
  }
  return { width: face.image.width, height: face.image.height };
}

/** ページ送りの文書でビューの `at` が指す先。page は連結面の spread の添字(1ページの面は null) */
export interface ViewTarget {
  face: number;
  page: number | null;
}

/**
 * ページ送りの文書でビューの `at` に書ける識別子と、その指す先(8.1.1)。
 * 1ページの面の識別子と、連結面のページの識別子。連結面そのものの識別子は含まない
 */
export function viewTargets(
  pages: readonly PageFace[],
): Map<string, ViewTarget> {
  const out = new Map<string, ViewTarget>();
  for (const [face, f] of pages.entries()) {
    if (isLinkedFace(f)) {
      for (const [page, p] of f.spread.entries())
        if (!out.has(p.id)) out.set(p.id, { face, page });
    } else if (!out.has(f.id)) out.set(f.id, { face, page: null });
  }
  return out;
}

/** 1ページの面の layout を、未知の値を single として読む(5.6) */
export function effectiveLayout(face: SinglePageFace): "auto" | "single" {
  return face.layout == null || face.layout === "auto" ? "auto" : "single";
}

/**
 * 見開き表示の組(9.2 の組み方の手順)。連結面と、layout が auto でない1ページの面は単独の組にする。
 * ほかの面は先頭から順に2つずつ組にする。単独の組の直前で相手が無い面も単独になる
 */
export function pageGroups(pages: readonly PageFace[]): PageFace[][] {
  const groups: PageFace[][] = [];
  let pending: PageFace | null = null;
  for (const face of pages) {
    if (isLinkedFace(face) || effectiveLayout(face) === "single") {
      if (pending) groups.push([pending]);
      pending = null;
      groups.push([face]);
    } else if (pending) {
      groups.push([pending, face]);
      pending = null;
    } else {
      pending = face;
    }
  }
  if (pending) groups.push([pending]);
  return groups;
}

/**
 * フォーカスの範囲(面の正規化座標)。`rect` があればそれ、無ければ `regions` が指す
 * 区画の `rect` をすべて含む最小の矩形。指す区画が 1 つも見つからなければ null
 */
export function focusRect(
  focus: ViewFocus,
  regions: readonly Region[] = [],
): Rect | null {
  if (focus.rect) return focus.rect;
  const hits = (focus.regions ?? []).flatMap(
    (rid) => regions.find((r) => r.id === rid)?.rect ?? [],
  );
  if (hits.length === 0) return null;
  const x0 = Math.min(...hits.map((r) => r.x));
  const y0 = Math.min(...hits.map((r) => r.y));
  const x1 = Math.max(...hits.map((r) => r.x + r.w));
  const y1 = Math.max(...hits.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * 文字領域の読み上げテキスト(runs があれば ruby を採る。text が無ければ空文字列)。
 * 圏点は読みに影響しない。記号は強調であって読む文字ではない
 */
export function readingForm(area: Pick<TextArea, "text" | "runs">): string {
  if (area.runs) {
    return area.runs
      .map((r) => (typeof r === "string" ? r : (r.ruby ?? r.text)))
      .join("");
  }
  return area.text ?? "";
}

/** 既定タイムライン(default: true があればそれ、無ければ先頭) */
export function defaultTimeline(
  doc: Pick<CoemicDocument, "timelines">,
): Timeline | undefined {
  const timelines = doc.timelines ?? [];
  return timelines.find((t) => t.default === true) ?? timelines[0];
}

/** 既定ミックス(default: true があればそれ、無ければ先頭) */
export function defaultMix(audio: Audio): Mix {
  return audio.mixes.find((m) => m.default === true) ?? audio.mixes[0]!;
}

/** 読み手が作品名として使う値(partOf.title があればそれ、無ければ title) */
export function workTitle(
  doc: Pick<CoemicDocument, "title" | "partOf">,
): string {
  return doc.partOf?.title ?? doc.title;
}

/** 文書が参照するリソースの参照文字列と、その位置。登場順(重複を含む) */
export function documentPaths(
  doc: CoemicDocument,
): { ref: string; kind: "image" | "audio"; at: string }[] {
  const out: { ref: string; kind: "image" | "audio"; at: string }[] = [];
  const image = (img: FaceImage, at: string) => {
    if (img.thumbnail != null)
      out.push({ ref: img.thumbnail, kind: "image", at: `${at}.thumbnail` });
    if (img.src != null)
      out.push({ ref: img.src, kind: "image", at: `${at}.src` });
    for (const [ti, tile] of (img.tiles ?? []).entries())
      out.push({ ref: tile.src, kind: "image", at: `${at}.tiles[${ti}].src` });
  };
  for (const { face, path } of faceEntries(doc)) {
    if (isLinkedFace(face)) {
      for (const [i, page] of face.spread.entries())
        image(page.image, `${path}.spread[${i}].image`);
    } else image(face.image, `${path}.image`);
  }
  for (const [li, timeline] of (doc.timelines ?? []).entries()) {
    const audio = timeline.audio;
    if (!audio) continue;
    const base = `timelines[${li}].audio`;
    for (const [mi, mix] of audio.mixes.entries())
      out.push({ ref: mix.src, kind: "audio", at: `${base}.mixes[${mi}].src` });
    for (const [ti, track] of (audio.tracks ?? []).entries())
      if (track.src != null)
        out.push({
          ref: track.src,
          kind: "audio",
          at: `${base}.tracks[${ti}].src`,
        });
  }
  return out;
}
