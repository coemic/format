import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTAINER_FIXED_HEADER_BYTES,
  ContainerError,
  readContainerPrefix,
  validateContainerHeader,
  validateContainerManifest,
} from "./container.ts";
import { type ByteReader, openContainer } from "./containerRead.ts";
import { buildContainer, ContainerInputError } from "./containerWrite.ts";
import type { CoemicDocument } from "./document.ts";
import { JsonTextError, parseJsonText } from "./json.ts";

// ---- 素材 ----

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536)
    crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
  return out;
}

const thumb = randomBytes(3_000);
const image = randomBytes(150_000);
const audio = randomBytes(1_000_003);

const document = (): CoemicDocument => ({
  coemicDocument: "1.0",
  title: "テスト",
  language: "ja",
  direction: "rtl",
  pages: [
    {
      id: "p1",
      image: {
        src: "pages/001.webp",
        width: 800,
        height: 1200,
        thumbnail: "thumbs/001.webp",
      },
    },
  ],
  timelines: [
    {
      id: "main",
      duration: 10000,
      views: [{ start: 0, at: "p1" }],
      audio: { mixes: [{ id: "full", src: "audio/book.full.m4a" }] },
    },
  ],
});

const resources = () => [
  { ref: "thumbs/001.webp", data: thumb, type: "image/webp" },
  { ref: "pages/001.webp", data: new Blob([image]), type: "image/webp" }, // Blob でも渡せる
  { ref: "audio/book.full.m4a", data: audio, type: "audio/mp4" },
];

const readerOf = (blob: Blob): ByteReader => ({
  async read(offset, length) {
    return new Uint8Array(
      await blob.slice(offset, offset + length).arrayBuffer(),
    );
  },
});

/** 実読みの回数と範囲を数える ByteReader */
const counting = (blob: Blob) => {
  const calls: [number, number][] = [];
  const inner = readerOf(blob);
  return {
    calls,
    reader: {
      read: (o: number, l: number) => (calls.push([o, l]), inner.read(o, l)),
    } satisfies ByteReader,
  };
};

const rejects = async (p: Promise<unknown>, code: ContainerError["code"]) => {
  await assert.rejects(
    p,
    (e: unknown) => e instanceof ContainerError && e.code === code,
  );
};

// ---- 書いて読む ----

test("往復: 文書・リソースと範囲読み", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  assert.equal(built.blob.type, "application/octet-stream");

  const c = await openContainer(readerOf(built.blob));
  assert.equal(c.document.title, "テスト");
  assert.deepEqual(c.issues, []);
  assert.deepEqual(c.resource("audio/book.full.m4a"), {
    size: audio.length,
    type: "audio/mp4",
  });
  assert.equal(c.resource("nothing"), null);
  // 格納順は渡した順
  assert.deepEqual(Object.keys(c.manifest.resources), [
    "thumbs/001.webp",
    "pages/001.webp",
    "audio/book.full.m4a",
  ]);

  assert.deepEqual(await c.read("pages/001.webp"), image);
  assert.deepEqual(await c.read("thumbs/001.webp"), thumb);
  for (const [s, e] of [
    [0, 1],
    [65535, 65537],
    [131072, 150000],
    [1, 2],
  ] as const) {
    assert.deepEqual(
      await c.read("pages/001.webp", s, e),
      image.subarray(s, e),
      `[${s}, ${e})`,
    );
  }
  assert.deepEqual(
    await c.read("audio/book.full.m4a", 999_999, 1_000_003),
    audio.subarray(999_999, 1_000_003),
  );
  // 範囲はリソースの大きさで切り詰める。空の範囲は空
  assert.equal((await c.read("thumbs/001.webp", 2_000, 99_999)).length, 1_000);
  assert.equal((await c.read("thumbs/001.webp", 10, 10)).length, 0);
  await rejects(c.read("nothing"), "format");
});

test("ファイルの構造: 固定部・ヘッダー直後の manifest・格納範囲が仕様の式どおり", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  const bytes = new Uint8Array(await built.blob.arrayBuffer());
  const { magicVersion, headerLength } = readContainerPrefix(bytes);
  assert.equal(magicVersion, "01");
  const headerJson = JSON.parse(
    new TextDecoder().decode(
      bytes.subarray(
        CONTAINER_FIXED_HEADER_BYTES,
        CONTAINER_FIXED_HEADER_BYTES + headerLength,
      ),
    ),
  );
  const header = validateContainerHeader(headerJson, headerLength);
  assert.ok(header.ok);
  // manifest はヘッダーの直後
  const loc = header.header.manifest;
  assert.equal(loc.offset, CONTAINER_FIXED_HEADER_BYTES + headerLength);
  const manifestJson = JSON.parse(
    new TextDecoder().decode(bytes.subarray(loc.offset, loc.offset + loc.size)),
  );
  const manifest = validateContainerManifest(
    manifestJson,
    header.header,
    headerLength,
  );
  assert.ok(manifest.ok, manifest.ok ? "" : JSON.stringify(manifest.issues));
  // 格納範囲は隙間なく並び、末尾がファイルの終わり
  let at = loc.offset + loc.size;
  for (const r of Object.values(manifest.manifest.resources)) {
    assert.equal(r.offset, at);
    at += r.size;
  }
  assert.equal(at, bytes.length);
});

test("読み出しは最初の 1 回でヘッダーと manifest を取得し、リソースは要求した範囲だけを読む", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  const { calls, reader } = counting(built.blob);
  const c = await openContainer(reader);
  assert.equal(calls.length, 1);
  calls.length = 0;
  await c.read("audio/book.full.m4a", 70_000, 70_010);
  assert.deepEqual(calls, [
    [c.manifest.resources["audio/book.full.m4a"]!.offset + 70_000, 10],
  ]);
});

test("破損: 切り詰められたファイルでは末尾を超えるリソースだけが format", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  const bytes = new Uint8Array(await built.blob.arrayBuffer());
  const truncated = await openContainer(
    readerOf(new Blob([bytes.subarray(0, bytes.length - 1000)])),
  );
  await rejects(truncated.read("audio/book.full.m4a"), "format");
  assert.deepEqual(await truncated.read("thumbs/001.webp"), thumb);
});

/** ファイルの中の同じ長さの文字列を置き換える(格納位置を変えずに改竄する) */
const patch = async (blob: Blob, from: string, to: string): Promise<Blob> => {
  assert.equal(from.length, to.length);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder("latin1").decode(bytes);
  const at = text.indexOf(from);
  assert.ok(at >= 0, from);
  bytes.set(new TextEncoder().encode(to), at);
  return new Blob([bytes]);
};

test("一部だけの不適合: 欠けたリソースは対象だけを取得できないものにする", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  // resources のメンバー名だけを書き換え、文書が参照するリソースを欠けさせる(格納位置は変わらない)
  const missing = await patch(
    built.blob,
    '"thumbs/001.webp":{"offset"',
    '"thumbs/00X.webp":{"offset"',
  );
  const c = await openContainer(readerOf(missing));
  assert.ok(c.issues.some((i) => /thumbs\/001\.webp/.test(i.message)));
  await rejects(c.read("thumbs/001.webp"), "format");
  assert.deepEqual(await c.read("pages/001.webp"), image); // 残りは読める
});

test("JSON テキスト: 不正な UTF-8・メンバー名の重複を拒否する", () => {
  assert.deepEqual(parseJsonText('{"a":{"b":1},"c":[{"b":2}]}'), {
    a: { b: 1 },
    c: [{ b: 2 }],
  });
  assert.throws(() => parseJsonText('{"a":1,"a":2}'), JsonTextError);
  assert.throws(() => parseJsonText('{"a":1,"\\u0061":2}'), JsonTextError);
  assert.throws(() => parseJsonText('{"x":{"a":1,"a":2}}'), JsonTextError);
  assert.doesNotThrow(() => parseJsonText('{"a":"a","b":"a:","c":"{"}'));
  assert.throws(
    () =>
      parseJsonText(new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])),
    JsonTextError,
  );
  // BOM は JSON テキストに含まれない
  assert.throws(
    () => parseJsonText(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d])),
    JsonTextError,
  );
});

test("magic: COEMIC でなければ format、バージョンが違えば version", async () => {
  await rejects(
    openContainer(
      readerOf(new Blob([new TextEncoder().encode("PK............")])),
    ),
    "format",
  );
  const built = await buildContainer({
    document: document(),
    resources: resources(),
  });
  const bytes = new Uint8Array(await built.blob.arrayBuffer());
  bytes.set(new TextEncoder().encode("COEMIC02"), 0);
  await rejects(openContainer(readerOf(new Blob([bytes]))), "version");
});

test("未知のメンバーは無視し、extras は保持する", async () => {
  const built = await buildContainer({
    document: document(),
    resources: [
      { ...resources()[0]!, extras: { note: 1 } },
      ...resources().slice(1),
    ],
    extras: { header: { tool: "test" }, manifest: { generated: "2026-08-29" } },
  });
  const c = await openContainer(readerOf(built.blob));
  assert.deepEqual(c.header.extras, { tool: "test" });
  assert.deepEqual(c.manifest.extras, { generated: "2026-08-29" });
  assert.deepEqual(c.manifest.resources["thumbs/001.webp"]!.extras, {
    note: 1,
  });
});

test("manifest の本仕様が定めないメンバーは、値を問わず無視して開く", async () => {
  const built = await buildContainer({
    document: document(),
    resources: resources(),
    extras: { manifest: { cover: "audio/book.full.m4a" } },
  });
  // extras の中のメンバーを manifest の直下へ移す(同じ長さにして、格納位置を変えない)
  const from = '"extras":{"cover":"audio/book.full.m4a"}';
  const c = await openContainer(
    readerOf(
      await patch(
        built.blob,
        from,
        '"cover":"audio/book.full.m4a"'.padEnd(from.length),
      ),
    ),
  );
  assert.deepEqual(c.issues, []);
  assert.equal(c.manifest.extras, undefined);
  assert.deepEqual(await c.read("thumbs/001.webp"), thumb);
});

test("リソース名: `__proto__` も参照文字列のまま往復する", async () => {
  const built = await buildContainer({
    document: document(),
    resources: [
      ...resources(),
      { ref: "__proto__", data: thumb, type: "image/webp" },
    ],
  });
  const c = await openContainer(readerOf(built.blob));
  assert.ok(Object.hasOwn(c.manifest.resources, "__proto__"));
  assert.deepEqual(await c.read("__proto__"), thumb);
  assert.equal(c.resource("constructor"), null);
});

test("制作ツールの要件: 不適合の文書・参照の欠け・重複は受け付けない", async () => {
  const bad = { ...document(), pages: [] } as CoemicDocument;
  await assert.rejects(
    buildContainer({ document: bad, resources: [] }),
    ContainerInputError,
  );
  await assert.rejects(
    buildContainer({ document: document(), resources: resources().slice(1) }),
    /thumbs\/001\.webp/,
  );
  await assert.rejects(
    buildContainer({
      document: document(),
      resources: [...resources(), resources()[0]!],
    }),
    /重複/,
  );
  await assert.rejects(
    buildContainer({
      document: document(),
      resources: resources(),
      extras: { header: { padding: "x".repeat(70_000) } },
    }),
    /ヘッダー/,
  );
  // 文書が参照するリソースは Coemic Document 1.0 の 3.7 の形式でなければならない
  await assert.rejects(
    buildContainer({
      document: document(),
      resources: resources().map((r) =>
        r.ref === "audio/book.full.m4a" ? { ...r, type: "audio/mpeg" } : r,
      ),
    }),
    /audio\/book\.full\.m4a\(audio\/mpeg\)/,
  );
  const shared = document();
  shared.timelines![0]!.audio!.mixes[0]!.src = "pages/001.webp";
  await assert.rejects(
    buildContainer({ document: shared, resources: resources() }),
    /pages\/001\.webp\(image\/webp\)/,
  );
});
