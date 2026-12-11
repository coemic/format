/**
 * Coemic Container 1.0 の型・検証。
 * 規範は container/1.0/spec.md。この実装は仕様に従う。
 * バイト列の読み書きそのもの(バイト範囲の取得)は持たず、
 * ヘッダー・manifest の構文と、両者と文書の整合を検査する。
 *
 * 検査は 1 か所(inspectContainerHeader / inspectContainerManifest)にまとめ、問題を 2 つに分ける(8):
 * `fatal` = 読み込みを中止するもの、`partial` = 読み込みを中止しないもの。
 * 適合検査(validate*)は両方を報告し、読み出し(openContainer)は fatal だけで止まる
 */
import * as z from "zod";
import {
  type CoemicDocument,
  checkDocument,
  documentPaths,
  type Extras,
  readDocument,
} from "./document.ts";
import { documentResources, isResourceMediaType } from "./resources.ts";

// ---- 定数 ----

/** この実装が従う仕様のバージョン */
export const CONTAINER_VERSION = "1.0";
/** magic の末尾 2 桁 = 仕様のメジャーバージョン */
export const CONTAINER_MAGIC_VERSION = "01";
/** ファイル先頭の magic(ASCII 8 バイト) */
export const CONTAINER_MAGIC = "COEMIC01";
/** magic の共通接頭辞(バージョン違いの検出用) */
export const CONTAINER_MAGIC_PREFIX = "COEMIC";
export const CONTAINER_EXTENSION = ".coemic";
/** magic(8)+ ヘッダー長 uint32(4) */
export const CONTAINER_FIXED_HEADER_BYTES = 12;
/** ヘッダーの長さ H の上限(バイト。3.3) */
export const CONTAINER_HEADER_MAX_BYTES = 65536;
/** 位置と格納範囲の終わりの上限(この値未満。3.1) */
export const CONTAINER_POSITION_LIMIT = 2 ** 53;

// ---- 型 ----

/** ヘッダーの `manifest`: manifest の格納位置 */
export interface ManifestLocation {
  /** ファイル先頭からの絶対バイト位置 */
  offset: number;
  /** 格納バイト数 */
  size: number;
  extras?: Extras;
}

/** ヘッダー JSON */
export interface ContainerHeader {
  manifest: ManifestLocation;
  extras?: Extras;
}

/** manifest の `resources` の1件 */
export interface ContainerResource {
  /** ファイル先頭からの絶対バイト位置 */
  offset: number;
  /** 格納バイト数 */
  size: number;
  /** メディア型 */
  type: string;
  extras?: Extras;
}

/** manifest JSON */
export interface ContainerManifest {
  document: CoemicDocument;
  resources: Record<string, ContainerResource>;
  extras?: Extras;
}

// ---- zod スキーマ(構文) ----

const extras = z.record(z.string(), z.unknown()).optional();
const offset = z.number().int().min(0);

const manifestLocationSchema = z.looseObject({
  offset,
  size: offset,
  extras,
});

/** ヘッダーの構文スキーマ(JSON Schema の生成にも使う) */
export const containerHeaderSchema = z.looseObject({
  manifest: manifestLocationSchema,
  extras,
});

export const containerResourceSchema = z.looseObject({
  offset,
  size: offset,
  type: z.string().min(1),
  extras,
});

/** manifest の構文スキーマ。`document` の中身は Coemic Document として別途検証する */
export const containerManifestSchema = z.looseObject({
  document: z.unknown(),
  resources: z.record(z.string(), containerResourceSchema),
  extras,
});

/**
 * 読み込みを止める manifest の構文(`document` と `resources` の型)。エントリと `extras` の
 * 不適合は対象だけに及ぶ(8)ので、ここでは中身を問わない
 */
const manifestFrameSchema = z.looseObject({
  document: z.record(z.string(), z.unknown()),
  resources: z.record(z.string(), z.unknown()),
  extras: z.unknown().optional(),
});

// ---- 先頭の固定部 ----

/**
 * コンテナを読めない理由。利用者に知らせるべき状況(8)を code で区別する:
 * `format` = コンテナではない・不適合・破損、`version` = 対応していないバージョン
 */
export type ContainerErrorCode = "format" | "version";

export class ContainerError extends Error {
  readonly code: ContainerErrorCode;
  constructor(code: ContainerErrorCode, message: string) {
    super(message);
    this.name = "ContainerError";
    this.code = code;
  }
}

/**
 * ファイル先頭の固定部(magic + ヘッダー長)を読む。
 * 先頭 6 バイトが `COEMIC` でなければ format、それ以外で magic が一致しなければ version の
 * エラー(推測して読み進めない)。ヘッダーの長さが上限を超えれば、読む前に format
 */
export function readContainerPrefix(bytes: Uint8Array): {
  magicVersion: string;
  headerLength: number;
} {
  if (bytes.length < CONTAINER_FIXED_HEADER_BYTES)
    throw new ContainerError("format", "コンテナではありません(短すぎます)");
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (!magic.startsWith(CONTAINER_MAGIC_PREFIX))
    throw new ContainerError("format", "コンテナではありません(magic 不一致)");
  if (magic !== CONTAINER_MAGIC)
    throw new ContainerError(
      "version",
      `対応していないコンテナのバージョンです: ${magic.slice(6)}`,
    );
  const headerLength = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(8, true);
  if (headerLength > CONTAINER_HEADER_MAX_BYTES)
    throw new ContainerError(
      "format",
      `ヘッダーが長すぎます(${headerLength} バイト)`,
    );
  return { magicVersion: magic.slice(6), headerLength };
}

// ---- 検査 ----

export interface ContainerIssue {
  path: string;
  message: string;
}

/** 検査の結果。`fatal` があれば読み込みを中止する。`partial` は読み込みを中止しない不適合 */
export interface Inspection<T> {
  /** fatal が無いときの値 */
  value: T | null;
  fatal: ContainerIssue[];
  partial: ContainerIssue[];
}

export type HeaderValidation =
  | { ok: true; header: ContainerHeader }
  | { ok: false; issues: ContainerIssue[] };
export type ManifestValidation =
  | { ok: true; manifest: ContainerManifest }
  | { ok: false; issues: ContainerIssue[] };

/** zod の問題を prefix の下のパス(`a.b[0]`)の問題に変換する */
function zodIssuesToContainerIssues(
  issues: z.ZodError["issues"],
  prefix = "",
): ContainerIssue[] {
  return issues.map((i) => {
    const path = i.path
      .map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`))
      .join("")
      .replace(/^\./, "");
    return {
      path: prefix && path ? `${prefix}.${path}` : path || prefix,
      message: i.message,
    };
  });
}

/** 格納範囲の始まりの下限: ヘッダーの直後(長さが分からなければ固定部の直後) */
const storageStart = (headerLength?: number): number =>
  CONTAINER_FIXED_HEADER_BYTES + (headerLength ?? 0);

/**
 * ヘッダーを検査する(4)。headerLength(H)を渡すと、manifest がヘッダーと重ならないことも見る。
 * ヘッダーの違反はすべて読み込みを中止するもの(8)なので、partial は常に空
 */
export function inspectContainerHeader(
  x: unknown,
  headerLength?: number,
): Inspection<ContainerHeader> {
  const r = containerHeaderSchema.safeParse(x);
  if (!r.success)
    return {
      value: null,
      fatal: zodIssuesToContainerIssues(r.error.issues),
      partial: [],
    };
  const header = r.data as ContainerHeader;
  const fatal: ContainerIssue[] = [];
  if (header.manifest.offset < storageStart(headerLength))
    fatal.push({
      path: "manifest.offset",
      message: "manifest の位置が固定部かヘッダーと重なっています",
    });
  if (header.manifest.offset + header.manifest.size >= CONTAINER_POSITION_LIMIT)
    fatal.push({
      path: "manifest.size",
      message: "manifest の格納範囲の終わりが 2^53 以上です",
    });
  return { value: fatal.length ? null : header, fatal, partial: [] };
}

export function validateContainerHeader(
  x: unknown,
  headerLength?: number,
): HeaderValidation {
  const r = inspectContainerHeader(x, headerLength);
  const issues = [...r.fatal, ...r.partial];
  return r.value && issues.length === 0
    ? { ok: true, header: r.value }
    : { ok: false, issues };
}

/** 格納範囲として読める最小の形(エントリのほかのメンバーが不適合でも、重なりの検査に入れる) */
const placeSchema = z.looseObject({ offset, size: offset });

interface NamedRange {
  name: string;
  start: number;
  end: number;
}

/** 格納範囲(manifest とエントリ)の重なりを報告する。長さ 0 の範囲はどれとも重ならない */
function overlapIssues(ranges: NamedRange[]): ContainerIssue[] {
  const issues: ContainerIssue[] = [];
  const sorted = ranges
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let reach = sorted[0];
  for (const cur of sorted.slice(1)) {
    if (reach && cur.start < reach.end)
      issues.push({
        path: cur.name,
        message: `格納範囲が ${reach.name} と重なっています`,
      });
    if (!reach || cur.end > reach.end) reach = cur;
  }
  return issues;
}

/** エントリ 1 件の、構文のほかの不適合(5.2)。header が無ければ見ない */
function entryProblems(
  resource: ContainerResource,
  header: ContainerHeader | undefined,
  headerLength: number | undefined,
): string[] {
  if (!header) return [];
  const problems: string[] = [];
  if (resource.offset < storageStart(headerLength))
    problems.push("格納範囲が固定部かヘッダーと重なっています");
  if (resource.offset + resource.size >= CONTAINER_POSITION_LIMIT)
    problems.push("格納範囲の終わりが 2^53 以上です");
  return problems;
}

/**
 * `resources` のエントリを、使えるもの(resources)と、重なりの検査に入れるもの(ranges)に分ける。
 * 使えないエントリは partial(そのリソースだけを取得できない)
 */
function inspectEntries(
  rawResources: Record<string, unknown>,
  header: ContainerHeader | undefined,
  headerLength: number | undefined,
  partial: ContainerIssue[],
) {
  const resources: Record<string, ContainerResource> = {};
  const ranges: NamedRange[] = [];
  for (const [ref, raw] of Object.entries(rawResources)) {
    const at = `resources[${JSON.stringify(ref)}]`;
    const place = placeSchema.safeParse(raw);
    // 終わりが 2^53 以上の範囲も重なりの検査には入れる(その範囲自体は partial)
    if (header && place.success)
      ranges.push({
        name: at,
        start: place.data.offset,
        end: place.data.offset + place.data.size,
      });
    const entry = containerResourceSchema.safeParse(raw);
    if (!entry.success) {
      partial.push(...zodIssuesToContainerIssues(entry.error.issues, at));
      continue;
    }
    const resource = entry.data as ContainerResource;
    const problems = entryProblems(resource, header, headerLength);
    if (problems.length > 0) {
      partial.push(...problems.map((message) => ({ path: at, message })));
      continue;
    }
    Object.defineProperty(resources, ref, {
      value: resource,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { resources, ranges };
}

/**
 * manifest を検査する(5)。value の `resources` は使えるエントリだけ、`extras` は使えるときだけを持つ。
 * 本仕様が定めないメンバーは検査せず、そのまま value に残す(3.5)
 *
 * - fatal: manifest の構造(`document`・`resources` の型)、文書のメジャーバージョンと JSON Schema への違反(5.1)
 * - partial(対象を value から外す): 個々のエントリの不適合(構文・ヘッダーとの重なり・終わりが 2^53 以上)、
 *   `extras` の不適合
 * - partial(報告だけ): 文書のそのほかの要件の違反(5.1)、文書が参照するリソースが `resources` に無い、
 *   文書が参照するリソースの `type` が Coemic Document 1.0 の 3.7 の形式でない、
 *   header があれば格納範囲の重なり(5.2。ほかのメンバーが不適合なエントリも含む)
 *
 * header を省くと、格納範囲の検査をしない
 */
export function inspectContainerManifest(
  x: unknown,
  header?: ContainerHeader,
  headerLength?: number,
): Inspection<ContainerManifest> {
  const frame = manifestFrameSchema.safeParse(x);
  if (!frame.success)
    return {
      value: null,
      fatal: zodIssuesToContainerIssues(frame.error.issues),
      partial: [],
    };
  const partial: ContainerIssue[] = [];
  const inDocument = (i: { path: string; message: string }) => ({
    path: i.path ? `document.${i.path}` : "document",
    message: i.message,
  });
  const doc = readDocument(frame.data.document);
  if (!doc.ok)
    return { value: null, fatal: doc.issues.map(inDocument), partial };
  partial.push(...checkDocument(doc.document).issues.map(inDocument));

  // メンバー名は入力のオブジェクトから読む(`__proto__` のような名前も所有プロパティのまま扱う)
  const rawResources = (x as { resources: Record<string, unknown> }).resources;
  const { resources, ranges } = inspectEntries(
    rawResources,
    header,
    headerLength,
    partial,
  );
  for (const res of documentResources(doc.document))
    if (!Object.hasOwn(rawResources, res.ref))
      partial.push({
        path: "resources",
        message: `文書が参照するリソースがありません: ${res.ref}(${res.at})`,
      });
  const checked = new Set<string>();
  for (const res of documentPaths(doc.document)) {
    const key = `${res.kind} ${res.ref}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const entry = Object.hasOwn(resources, res.ref)
      ? resources[res.ref]
      : undefined;
    if (entry && !isResourceMediaType(res.kind, entry.type))
      partial.push({
        path: `resources[${JSON.stringify(res.ref)}].type`,
        message: `文書が参照する${res.kind === "image" ? "画像" : "音声"}の形式ではありません: ${entry.type}(${res.at})`,
      });
  }
  const manifestExtras = extras.safeParse(frame.data.extras);
  if (!manifestExtras.success)
    partial.push(
      ...zodIssuesToContainerIssues(manifestExtras.error.issues, "extras"),
    );
  if (header)
    partial.push(
      ...overlapIssues([
        {
          name: "manifest",
          start: header.manifest.offset,
          end: header.manifest.offset + header.manifest.size,
        },
        ...ranges,
      ]),
    );

  const { document: _d, resources: _r, extras: _e, ...rest } = frame.data;
  return {
    value: {
      ...rest,
      document: doc.document,
      resources,
      ...(manifestExtras.success && manifestExtras.data
        ? { extras: manifestExtras.data }
        : {}),
    },
    fatal: [],
    partial,
  };
}

/**
 * manifest の適合検査。文書の適合・リソースの網羅と形式・各エントリと、
 * header があれば格納範囲の重なりを見る。headerLength を渡すとヘッダーとの重なりも見る
 */
export function validateContainerManifest(
  x: unknown,
  header?: ContainerHeader,
  headerLength?: number,
): ManifestValidation {
  const r = inspectContainerManifest(x, header, headerLength);
  const issues = [...r.fatal, ...r.partial];
  return r.value && issues.length === 0
    ? { ok: true, manifest: r.value }
    : { ok: false, issues };
}
