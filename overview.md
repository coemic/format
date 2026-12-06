# Coemic Format の概要

Coemic Format はボイスコミック(ページ画像に音声を同期させて読む漫画)を配信するための
形式の総称である。次の2つの規格からなる。


| 規格                   | 内容                                                                | バージョン | 規範                                        |
| -------------------- | ----------------------------------------------------------------- | ----- | ----------------------------------------- |
| **Coemic Document**  | 1つの配信単位(1冊・1話)の作品そのもの。ページ・文字領域・タイムライン・作品情報を JSON で表す              | 1.0   | [document/1.0/](document/1.0/README.md)   |
| **Coemic Container** | 文書(Coemic Document)と、それが参照するリソース(画像・音声)を1つのファイル(`.coemic`)にまとめる形式 | 1.0   | [container/1.0/](container/1.0/README.md) |


## 規格どうしの関係

- 文書は作品を表す。**リソースの格納・配信・保護の方法は文書に含まれない**。
文書のリソースの参照は配信物の中を指す相対参照であり、解決の方法は配信形態によって決まる
- コンテナは文書を内包し、文書に書かれた参照文字列をそのままキーにしてリソースを持つ

## 制作ガイド

[Coemic Document 1.0 制作ガイド](guide/README.md)では、文書におけるデータの意図と書き方を図と例を用いて解説している。このガイドは非規範であり、要件を定めるものではない。

## 固定の名前


| 項目          | 値                                      | 定める規格     |
| ----------- | -------------------------------------- | --------- |
| 文書の形式の宣言    | `"coemicDocument": "1.0"`              | Document  |
| 文書のファイル名    | `coemic.json`                          | Document  |
| 文書のメディア型    | `application/vnd.coemic-document+json` | Document  |
| コンテナの拡張子    | `.coemic`                              | Container |
| コンテナの magic | `COEMIC01`(末尾2桁が仕様のメジャーバージョン)          | Container |


## JSON Schema

各規格の JSON Schema は、各規格のディレクトリの `schema/` にあり、次の URL でも公開している。


JSON Schema が表すのは値の型と形式・メンバーの有無で、ほかの要件(参照の解決・格納位置の整合など)は各規格の spec.md に従って検査する。


| JSON Schema                   | URL                                                                                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coemic Document 1.0           | [https://coemic.dev/document/1.0/schema/coemic-document.schema.json](https://coemic.dev/document/1.0/schema/coemic-document.schema.json)                       |
| Coemic Container 1.0 ヘッダー     | [https://coemic.dev/container/1.0/schema/coemic-container-header.schema.json](https://coemic.dev/container/1.0/schema/coemic-container-header.schema.json)     |
| Coemic Container 1.0 manifest | [https://coemic.dev/container/1.0/schema/coemic-container-manifest.schema.json](https://coemic.dev/container/1.0/schema/coemic-container-manifest.schema.json) |
