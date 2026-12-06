/**
 * Coemic Container 1.0 の読み出し(spec.md の 6「読み出しの手順」)。
 * 「位置 p から長さ n のバイト列を読む」操作(ByteReader)だけに依存し、ファイル全体を
 * 取得せずに、ヘッダー・manifest と必要なリソースの格納範囲だけを読む(3.4)。
 * 読み込みを中止しない不適合(8)では読み込みを止めず、使えないリソースを取得できないものにする
 */

import {
  CONTAINER_FIXED_HEADER_BYTES,
  ContainerError,
  type ContainerHeader,
  type ContainerIssue,
  type ContainerManifest,
  type ContainerResource,
  inspectContainerHeader,
  inspectContainerManifest,
  readContainerPrefix,
} from "./container.ts";
import type { CoemicDocument } from "./document.ts";
import { JsonTextError, parseJsonText } from "./json.ts";

/**
 * バイト範囲の読み出し(3.4)。HTTP の Range 要求・ファイルの部分読み出しなど、
 * 手段はこの仕様の範囲外なので利用側が与える
 */
export interface ByteReader {
  /**
   * 位置 offset から最大 length バイトを読む。ファイル末尾で切れるときは短い結果を返す
   * (読み出し側が長さを確かめる)
   */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** 開いたコンテナから見えるリソースの素性 */
export interface ContainerResourceInfo {
  /** バイト数 */
  size: number;
  /** メディア型 */
  type: string;
}

/** 開いたコンテナ。文書と、リソースの範囲読みを提供する */
export interface Container {
  header: ContainerHeader;
  /**
   * 検証済みの manifest。`document` には読み込みを中止しない不適合がある場合があり、
   * その不適合は `issues` に記録される。
   * `resources` は使えるエントリだけを含む
   */
  manifest: ContainerManifest;
  document: CoemicDocument;
  /** 読み込みを中止しない不適合(8)。使えないエントリは `manifest.resources` に無い */
  issues: ContainerIssue[];
  /** 参照文字列(`resources` のメンバー名そのもの。5.3)のリソース。無ければ null */
  resource(ref: string): ContainerResourceInfo | null;
  /** リソースの範囲 [start, end) を読む(省略時は全体。範囲はリソースの大きさで切り詰める) */
  read(ref: string, start?: number, end?: number): Promise<Uint8Array>;
}

export interface OpenContainerOptions {
  /** 最初にまとめて読む量。ヘッダーと manifest がここに収まれば読み出しは 1 回で済む(6 の非規範の注記) */
  headBytes?: number;
}

/** 先頭からまとめて読む既定の量。小さな本ならヘッダー・manifest がこの 1 回で揃う */
export const DEFAULT_HEAD_BYTES = 65536;

/** UTF-8 の JSON テキストとして読む。不正な UTF-8・JSON・メンバー名の重複は破損(8) */
const parseJson = (bytes: Uint8Array, what: string): unknown => {
  try {
    return parseJsonText(bytes);
  } catch (e) {
    const reason =
      e instanceof JsonTextError ? e.message : "JSON として読めません";
    throw new ContainerError("format", `${what}: ${reason}`);
  }
};

/** 格納範囲を読む。ファイルからはみ出していれば破損(8) */
async function readExact(
  reader: ByteReader,
  offset: number,
  length: number,
  what: string,
): Promise<Uint8Array> {
  if (length === 0) return new Uint8Array(0);
  const bytes = await reader.read(offset, length);
  if (bytes.length < length)
    throw new ContainerError(
      "format",
      `${what}の格納範囲がファイルからはみ出しています`,
    );
  return bytes;
}

/**
 * コンテナを開く: 固定部と magic(3.2)→ ヘッダー(4)→ manifest(5)の順。
 * 不適合・破損は code が `format`、バージョン違いは `version` の ContainerError を投げる
 */
export async function openContainer(
  reader: ByteReader,
  options: OpenContainerOptions = {},
): Promise<Container> {
  const headBytes = Math.max(
    CONTAINER_FIXED_HEADER_BYTES,
    options.headBytes ?? DEFAULT_HEAD_BYTES,
  );
  let head = await reader.read(0, headBytes);
  const { headerLength } = readContainerPrefix(head);
  const headerEnd = CONTAINER_FIXED_HEADER_BYTES + headerLength;
  if (head.length < headerEnd)
    head = await readExact(reader, 0, headerEnd, "ヘッダー");

  const headerResult = inspectContainerHeader(
    parseJson(
      head.subarray(CONTAINER_FIXED_HEADER_BYTES, headerEnd),
      "ヘッダー",
    ),
    headerLength,
  );
  if (!headerResult.value)
    throw new ContainerError(
      "format",
      `ヘッダーが仕様に適合しません: ${describe(headerResult.fatal)}`,
    );
  const header = headerResult.value;

  // manifest の格納範囲。最初の読み出しに収まっていれば読み直さない(6 の注記)
  const manifestEnd = header.manifest.offset + header.manifest.size;
  const manifestBytes =
    manifestEnd <= head.length
      ? head.subarray(header.manifest.offset, manifestEnd)
      : await readExact(
          reader,
          header.manifest.offset,
          header.manifest.size,
          "manifest",
        );
  const manifestResult = inspectContainerManifest(
    parseJson(manifestBytes, "manifest"),
    header,
    headerLength,
  );
  if (!manifestResult.value)
    throw new ContainerError(
      "format",
      `manifest が仕様に適合しません: ${describe(manifestResult.fatal)}`,
    );
  const manifest = manifestResult.value;

  const entryOf = (ref: string): ContainerResource | undefined =>
    Object.hasOwn(manifest.resources, ref)
      ? manifest.resources[ref]
      : undefined;

  return {
    header,
    manifest,
    document: manifest.document,
    issues: [...headerResult.partial, ...manifestResult.partial],
    resource(ref) {
      const resource = entryOf(ref);
      return resource ? { size: resource.size, type: resource.type } : null;
    },
    async read(ref, start = 0, end) {
      const resource = entryOf(ref);
      if (!resource)
        throw new ContainerError("format", `リソースがありません: ${ref}`);
      const from = Math.min(Math.max(0, start), resource.size);
      const to = Math.max(from, Math.min(end ?? resource.size, resource.size));
      return await readExact(
        reader,
        resource.offset + from,
        to - from,
        `リソース ${ref}`,
      );
    },
  };
}

function describe(issues: { path: string; message: string }[]): string {
  return issues
    .slice(0, 3)
    .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
    .join(" / ");
}
