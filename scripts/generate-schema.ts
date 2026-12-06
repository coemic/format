/**
 * zod スキーマから各規格の JSON Schema を生成する。
 * 出力先は各規格ディレクトリの schema/(構文の検証用。制約は spec.md に従って別途検査する)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  CONTAINER_VERSION,
  containerHeaderSchema,
  containerManifestSchema,
} from "../src/container.ts";
import { DOCUMENT_VERSION, documentSchema } from "../src/document.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type JsonSchema = Record<string, unknown>;

const toJson = (schema: z.ZodType): JsonSchema =>
  z.toJSONSchema(schema, {
    target: "draft-2020-12",
    unrepresentable: "any",
  }) as JsonSchema;

const targets: {
  json: JsonSchema;
  out: string;
  title: string;
  description: string;
}[] = [
  {
    json: toJson(documentSchema),
    out: "document/1.0/schema/coemic-document.schema.json",
    title: `Coemic Document ${DOCUMENT_VERSION}`,
    description:
      "構文の検証用。参照整合性などの制約は仕様(spec.md)に従って別途検査する",
  },
  {
    json: toJson(containerHeaderSchema),
    out: "container/1.0/schema/coemic-container-header.schema.json",
    title: `Coemic Container ${CONTAINER_VERSION} ヘッダー`,
    description:
      "ヘッダー JSON の構文の検証用。格納位置の整合などの制約は仕様(spec.md)に従って別途検査する",
  },
  {
    json: toJson(containerManifestSchema),
    out: "container/1.0/schema/coemic-container-manifest.schema.json",
    title: `Coemic Container ${CONTAINER_VERSION} manifest`,
    description:
      "manifest JSON の構文の検証用。document は Coemic Document の JSON Schema で検証する。リソースの網羅などの制約は仕様(spec.md)に従って別途検査する",
  },
];

const LINE_WIDTH = 80;

/**
 * JSON を2スペースの字下げで書く。オブジェクトはメンバーごとに改行し、
 * プリミティブだけの配列は、行頭から末尾の `,` までが LINE_WIDTH 桁に収まれば1行に書く。
 * head は値の前に書く字下げとメンバー名、tail は値の後に書く `,`
 */
function format(value: unknown, indent = "", head = "", tail = ""): string {
  const inner = `${indent}  `;
  const block = (open: string, items: string[], close: string) =>
    items.length === 0
      ? `${head}${open}${close}${tail}`
      : `${head}${open}\n${items.join("\n")}\n${indent}${close}${tail}`;
  const comma = (i: number, length: number) => (i < length - 1 ? "," : "");
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== "object")) {
      const line = `${head}[${value.map((v) => JSON.stringify(v)).join(", ")}]${tail}`;
      if (line.length <= LINE_WIDTH) return line;
    }
    return block(
      "[",
      value.map((v, i) => format(v, inner, inner, comma(i, value.length))),
      "]",
    );
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return block(
      "{",
      entries.map(([k, v], i) =>
        format(
          v,
          inner,
          `${inner}${JSON.stringify(k)}: `,
          comma(i, entries.length),
        ),
      ),
      "}",
    );
  }
  return `${head}${JSON.stringify(value)}${tail}`;
}

for (const t of targets) {
  const out = resolve(root, t.out);
  const { $schema: _, ...body } = t.json;
  const json = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: t.title,
    description: t.description,
    ...body,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${format(json)}\n`);
  console.log(`wrote ${out}`);
}
