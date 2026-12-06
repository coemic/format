/**
 * Coemic Container 1.0 の生成(spec.md の 7「制作ツールの要件」)。
 * 適合する文書と、文書が相対パス参照で参照するリソースのすべてを受け取り、固定部・ヘッダー・
 * manifest・リソース本体の順にファイルを組み立てる。manifest はヘッダーの直後に置き(4.1)、
 * リソース本体は受け取った順に置く(推奨の順序 5.2 は呼び出し側が守る)
 */

import {
  CONTAINER_FIXED_HEADER_BYTES,
  CONTAINER_HEADER_MAX_BYTES,
  CONTAINER_MAGIC,
  type ContainerHeader,
  type ContainerManifest,
  type ContainerResource,
} from "./container.ts";
import {
  type CoemicDocument,
  documentPaths,
  type Extras,
  validateDocument,
} from "./document.ts";
import { documentResources, isResourceMediaType } from "./resources.ts";

/** コンテナに格納するリソース 1 件 */
export interface ContainerResourceInput {
  /** 文書に書かれた参照文字列そのもの(`resources` のメンバー名になる。5.3) */
  ref: string;
  /** リソース本体。Blob は全体をメモリに読み込まずに格納する */
  data: Uint8Array | Blob;
  /** メディア型 */
  type: string;
  extras?: Extras;
}

export interface BuildContainerInput {
  /** 内包する文書。Coemic Document 1.0 に適合していなければならない */
  document: CoemicDocument;
  /**
   * 格納するリソース(格納順 = この並び)。文書が相対パス参照で参照するものをすべて含み、
   * 文書が参照するものは Coemic Document 1.0 の 3.7 の形式であること
   */
  resources: ContainerResourceInput[];
  /** ヘッダー・manifest の `extras`(3.5) */
  extras?: { header?: Extras; manifest?: Extras };
}

export interface BuildContainerResult {
  /** 完成したコンテナ(`application/octet-stream`。3.6) */
  blob: Blob;
}

const encoder = new TextEncoder();

const sizeOf = (data: Uint8Array | Blob): number =>
  data instanceof Uint8Array ? data.length : data.size;

/** 制作ツールの要件(7)を満たさない入力 */
export class ContainerInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContainerInputError";
  }
}

const listed = (items: string[]): string =>
  `${items.slice(0, 5).join(", ")}${items.length > 5 ? ` 他 ${items.length - 5} 件` : ""}`;

/** 入力が制作ツールの要件(7)を満たすかを確かめ、検証済みの文書を返す */
function checkInput(input: BuildContainerInput): CoemicDocument {
  const doc = validateDocument(input.document);
  if (!doc.ok) {
    throw new ContainerInputError(
      `文書が Coemic Document 1.0 に適合しません: ${doc.issues
        .slice(0, 3)
        .map((i) => `${i.path}: ${i.message}`)
        .join(" / ")}`,
    );
  }
  const byRef = new Map<string, ContainerResourceInput>();
  for (const r of input.resources) {
    if (byRef.has(r.ref))
      throw new ContainerInputError(
        `リソースの参照文字列が重複しています: ${r.ref}`,
      );
    if (!r.type)
      throw new ContainerInputError(
        `リソースのメディア型がありません: ${r.ref}`,
      );
    byRef.set(r.ref, r);
  }
  const referenced = documentResources(doc.document);
  const missing = referenced.filter((r) => !byRef.has(r.ref));
  if (missing.length > 0)
    throw new ContainerInputError(
      `文書が参照するリソースがありません: ${listed(missing.map((r) => r.ref))}`,
    );
  const unsupported = new Map<string, string>();
  for (const r of documentPaths(doc.document))
    if (!isResourceMediaType(r.kind, byRef.get(r.ref)?.type ?? ""))
      unsupported.set(
        `${r.kind} ${r.ref}`,
        `${r.ref}(${byRef.get(r.ref)?.type})`,
      );
  if (unsupported.size > 0)
    throw new ContainerInputError(
      `文書が参照するリソースが Coemic Document 1.0 の 3.7 の形式ではありません: ${listed(
        [...unsupported.values()],
      )}`,
    );
  return doc.document;
}

/** コンテナを組み立てる */
export async function buildContainer(
  input: BuildContainerInput,
): Promise<BuildContainerResult> {
  const document = checkInput(input);

  // レイアウトの確定(固定点反復): ヘッダー長 → manifest の位置 → リソースの位置 → manifest の
  // 大きさ → ヘッダー長 … が安定するまで回す(位置の桁数で JSON の長さが変わる。数回で収束する)
  let manifestOffset = CONTAINER_FIXED_HEADER_BYTES;
  let manifestSize = 0;
  let manifestBytes = new Uint8Array(0);
  let headerBytes = new Uint8Array(0);
  for (let i = 0; ; i++) {
    let at = manifestOffset + manifestSize;
    // メンバー名は参照文字列そのもの。`__proto__` のような名前も所有プロパティとして持つ
    const resources: Record<string, ContainerResource> = {};
    for (const r of input.resources) {
      const size = sizeOf(r.data);
      const entry: ContainerResource = {
        offset: at,
        size,
        type: r.type,
        ...(r.extras ? { extras: r.extras } : {}),
      };
      Object.defineProperty(resources, r.ref, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      at += size;
    }
    const manifest: ContainerManifest = {
      document,
      resources,
      ...(input.extras?.manifest ? { extras: input.extras.manifest } : {}),
    };
    manifestBytes = encoder.encode(JSON.stringify(manifest));
    const header: ContainerHeader = {
      manifest: { offset: manifestOffset, size: manifestBytes.length },
      ...(input.extras?.header ? { extras: input.extras.header } : {}),
    };
    headerBytes = encoder.encode(JSON.stringify(header));
    if (headerBytes.length > CONTAINER_HEADER_MAX_BYTES)
      throw new ContainerInputError(
        `ヘッダーが ${CONTAINER_HEADER_MAX_BYTES} バイトを超えています`,
      );
    const nextManifestOffset =
      CONTAINER_FIXED_HEADER_BYTES + headerBytes.length;
    if (
      nextManifestOffset === manifestOffset &&
      manifestBytes.length === manifestSize
    )
      break;
    if (i >= 10) throw new Error("コンテナのレイアウトが収束しません");
    manifestOffset = nextManifestOffset;
    manifestSize = manifestBytes.length;
  }

  // 組み立て: 固定部 + ヘッダー + manifest + リソース本体(3.1)
  const fixed = new Uint8Array(CONTAINER_FIXED_HEADER_BYTES);
  fixed.set(encoder.encode(CONTAINER_MAGIC), 0);
  new DataView(fixed.buffer).setUint32(8, headerBytes.length, true);
  const parts: (Uint8Array | Blob)[] = [fixed, headerBytes, manifestBytes];
  for (const r of input.resources) parts.push(r.data);
  return {
    blob: new Blob(parts as BlobPart[], { type: "application/octet-stream" }),
  };
}
