# リファレンス実装

Coemic Format の各規格の型・検証(zod)・アルゴリズムを TypeScript で実装したものです。

規範は各規格の spec.md([Coemic Document 1.0](../document/1.0/spec.md)・[Coemic Container 1.0](../container/1.0/spec.md))です。

仕様と実装が食い違う場合は仕様が正しく、実装の誤りです。

## モジュール


| モジュール                                    | 内容                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [`document.ts`](document.ts)             | Coemic Document の型と検証。リーディングシステムの読み込み(`readDocument`。JSON Schema と同じ範囲)と、検証ツールの検査(`validateDocument` / `parseDocument`)。連結面の並び・見開き表示の組み方などの導出 |
| [`shape.ts`](shape.ts)                   | 文字領域と区画の `shape`(SVG の path data)の検査・外接矩形・折れ線の輪郭                                                                                              |
| [`json.ts`](json.ts)                     | 規格の JSON テキストの解析。不正な UTF-8 とメンバー名の重複を拒否する                                                                                                     |
| [`resources.ts`](resources.ts)           | 文書が参照するリソースの列挙とリソースの形式(Coemic Document 1.0 の 3.7)の判定                                                                                          |
| [`container.ts`](container.ts)           | コンテナのヘッダー・manifest の型と検証、先頭固定部の読み取り                                                                                                           |
| [`containerRead.ts`](containerRead.ts)   | コンテナの読み出し(`openContainer`)。バイト範囲の読み出し(`ByteReader`)だけに依存し、manifest の検証とリソースの範囲読みを行う                                                           |
| [`containerWrite.ts`](containerWrite.ts) | コンテナの生成(`buildContainer`)。文書とリソースから固定部・ヘッダー・manifest・リソース本体を組み立てる                                                                             |


## インストール

npm のパッケージ `@coemic/format` として配布しています。

```sh
npm install @coemic/format
```

パッケージに含まれるのはリファレンス実装だけで、規格の本文と JSON Schema は含まれません。

JSON Schema の公開先は[概要](../overview.md#json-schema)を参照してください。

## バージョン

パッケージのバージョンは semver に従い、メジャーバージョンを実装する規格のメジャーバージョンにそろえます。


同じメジャーバージョンの中では、互換性のない変更をしません。


| 部分   | 意味                                                 |
| ---- | -------------------------------------------------- |
| メジャー | 実装する Coemic Document と Coemic Container のメジャーバージョン |
| マイナー | 規格の新しいマイナーバージョンへの対応と、API の追加                       |
| パッチ  | 実装の誤りの修正                                           |





| パッケージ | Coemic Document | Coemic Container |
| ----- | --------------- | ---------------- |
| 1.x   | 1.0             | 1.0              |


実装している規格のバージョンは、`DOCUMENT_VERSION` と `CONTAINER_VERSION` でも確かめられます。

## 使用例

### 文書の検証

```js
import { readFile } from "node:fs/promises";
import { parseJsonText, validateDocument } from "@coemic/format";

// 不正な UTF-8・JSON の構文の誤り・メンバー名の重複は JsonTextError になる
const data = parseJsonText(await readFile("coemic.json"));
const result = validateDocument(data);
if (result.ok) {
  console.log(result.document.title);
} else {
  for (const issue of result.issues) {
    console.error(`${issue.path}: ${issue.message}`);
  }
}
```

### コンテナの生成

`buildContainer` には、文書と、文書が参照するリソースのすべてを渡します。
文書の不適合・リソースの不足・リソースの形式の誤りは `ContainerInputError` になります。

```js
import { readFile, writeFile } from "node:fs/promises";
import { buildContainer, parseDocument, parseJsonText } from "@coemic/format";

const document = parseDocument(parseJsonText(await readFile("coemic.json")));
const { blob } = await buildContainer({
  document,
  resources: [
    {
      ref: "pages/001.webp",
      data: await readFile("pages/001.webp"),
      type: "image/webp",
    },
  ],
});
await writeFile("book.coemic", new Uint8Array(await blob.arrayBuffer()));
```

### コンテナの読み出し

`openContainer` はファイル全体を読み込みません。ヘッダー・manifest と要求されたリソースの範囲だけを、
`ByteReader` の `read(offset, length)` で読み出します。`ByteReader` は HTTP の Range 要求でも実装できます。

```js
import { open } from "node:fs/promises";
import { openContainer } from "@coemic/format";

const file = await open("book.coemic");
const container = await openContainer({
  async read(offset, length) {
    const buffer = new Uint8Array(length);
    const { bytesRead } = await file.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  },
});
console.log(container.document.title);
const image = await container.read("pages/001.webp");
await file.close();
```

読み込みを中止する不適合と破損は `code` が `format`、対応していないバージョンは `code` が `version` の
`ContainerError` になります。読み込みを中止しない不適合は `container.issues` に入ります。

## 開発

リポジトリのルートで実行します。

```sh
npm ci
npm test          # テスト
npm run check     # 型検査
npm run build     # ビルド(dist/ に JS と型定義を出力する)
npm run schema    # JSON Schema を生成する(*/1.0/schema/)
```