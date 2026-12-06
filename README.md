# Coemic Format

![coemic](.github/logo.png)

Coemic Format はボイスコミックのためのオープンな規格です。

規格の本文・制作ガイド・JSON Schema は、ドキュメントサイト [https://coemic.dev/](https://coemic.dev/) でも確認できます。

## 構成


| パス                                        | 内容                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| [overview.md](overview.md)                | Coemic Format の概要                                                          |
| [document/1.0/](document/1.0/README.md)   | Coemic Document 1.0。README.md = 表記規約・用語、spec.md = 規範、schema/ = JSON Schema |
| [container/1.0/](container/1.0/README.md) | Coemic Container 1.0。構成は document/1.0/ と同じ                                 |
| [guide/](guide/README.md)                 | Coemic Document 1.0 制作ガイド(非規範)。README.md = 本文、qa.md = Q&A、figures/ = 図     |
| [src/](src/README.md)                     | リファレンス実装(TypeScript)                                                       |
| scripts/                                  | JSON Schema の生成用スクリプト                                                      |


## リファレンス実装

npm のパッケージ `@coemic/format` として配布しています。使い方は [src/README.md](src/README.md) を参照してください。

```sh
npm install @coemic/format
```

## ライセンス

[MIT License](LICENSE)

- ソースコード(`src/`・`scripts/`)
- JSON Schema(`*/1.0/schema/`)