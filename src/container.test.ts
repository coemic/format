import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ContainerError,
  type ContainerHeader,
  inspectContainerHeader,
  inspectContainerManifest,
  readContainerPrefix,
  validateContainerHeader,
  validateContainerManifest,
} from "./container.ts";
import type { PagedDocument, SinglePageFace } from "./document.ts";
import { documentResources, isResourceMediaType } from "./resources.ts";

const plainHeader = (): ContainerHeader => ({
  manifest: { offset: 100, size: 500 },
});

const document = (): PagedDocument => ({
  coemicDocument: "1.0",
  title: "作品",
  language: "ja",
  direction: "rtl",
  pages: [
    {
      id: "p1",
      image: {
        src: "pages/001.webp",
        width: 100,
        height: 200,
        thumbnail: "thumbs/001.webp",
      },
    },
    {
      id: "p2",
      image: {
        width: 100,
        height: 200,
        tiles: [
          { src: "pages/002-1.webp", x: 0, y: 0, width: 100, height: 200 },
        ],
      },
    },
  ],
  timelines: [
    {
      id: "t1",
      duration: 1000,
      views: [
        { start: 0, at: "p1" },
        { start: 500, at: "p2" },
      ], // すべての面がどれかのビューから指される必要がある
      audio: { mixes: [{ id: "m1", src: "audio/full.m4a" }] },
    },
  ],
});

const manifest = () => ({
  document: document(),
  resources: {
    "thumbs/001.webp": { offset: 600, size: 1000, type: "image/webp" },
    "pages/001.webp": { offset: 1600, size: 2000, type: "image/webp" },
    "pages/002-1.webp": { offset: 3600, size: 2000, type: "image/webp" },
    "audio/full.m4a": { offset: 5600, size: 70000, type: "audio/mp4" },
  },
});

const issuesOf = (r: {
  ok: boolean;
  issues?: { path: string; message: string }[];
}): string[] => (r.ok ? [] : r.issues!.map((i) => `${i.path}: ${i.message}`));

test("先頭の固定部: magic・バージョン・ヘッダー長", () => {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode("COEMIC01"), 0);
  new DataView(bytes.buffer).setUint32(8, 1234, true);
  assert.deepEqual(readContainerPrefix(bytes), {
    magicVersion: "01",
    headerLength: 1234,
  });
  for (const magic of ["COEMIC02", "COEMICxx"]) {
    bytes.set(new TextEncoder().encode(magic), 0);
    assert.throws(
      () => readContainerPrefix(bytes),
      (e: unknown) => e instanceof ContainerError && e.code === "version",
      magic,
    );
  }
  bytes.set(new TextEncoder().encode("PKabcdef"), 0);
  assert.throws(
    () => readContainerPrefix(bytes),
    (e: unknown) => e instanceof ContainerError && e.code === "format",
  );
  assert.throws(
    () => readContainerPrefix(bytes.subarray(0, 8)),
    (e: unknown) => e instanceof ContainerError && e.code === "format",
  );
  // ヘッダーの長さが上限を超えれば、読む前に破損として扱う
  bytes.set(new TextEncoder().encode("COEMIC01"), 0);
  new DataView(bytes.buffer).setUint32(8, 65537, true);
  assert.throws(
    () => readContainerPrefix(bytes),
    (e: unknown) => e instanceof ContainerError && e.code === "format",
  );
});

test("ヘッダー: manifest の格納位置と extras。本仕様が定めないメンバーは無視する", () => {
  assert.ok(validateContainerHeader(plainHeader()).ok);
  for (const unknown of [{ future: 1 }, { vendor: { alg: "x" } }, { flag: 42 }])
    assert.ok(validateContainerHeader({ ...plainHeader(), ...unknown }).ok);
  assert.ok(
    validateContainerHeader({
      manifest: { offset: 100, size: 500, future: 1 },
    }).ok,
  );
  assert.ok(!validateContainerHeader({ future: 1 }).ok); // manifest が無い
  assert.ok(!validateContainerHeader({ ...plainHeader(), extras: 1 }).ok);
  assert.ok(
    !validateContainerHeader({
      ...plainHeader(),
      manifest: { offset: 4, size: 500 },
    }).ok,
  );
  assert.ok(
    !validateContainerHeader({
      manifest: { offset: 100, size: 2 ** 53 - 100 },
    }).ok,
  );
  // H を渡すと、manifest がヘッダーと重なることも検査する(12 + H 以降)
  assert.ok(validateContainerHeader(plainHeader(), 88).ok);
  assert.ok(!validateContainerHeader(plainHeader(), 89).ok);
  // ヘッダーの違反はすべて読み込みを中止するもの
  const bad = inspectContainerHeader({ manifest: { offset: -1, size: 1 } });
  assert.equal(bad.value, null);
  assert.ok(bad.fatal.length > 0 && bad.partial.length === 0);
});

test("manifest: 文書の適合・リソースの網羅・格納範囲", () => {
  assert.ok(validateContainerManifest(manifest(), plainHeader()).ok);
  assert.ok(validateContainerManifest(manifest()).ok);

  const missing = manifest();
  delete (missing.resources as Record<string, unknown>)["pages/002-1.webp"];
  assert.ok(
    issuesOf(validateContainerManifest(missing, plainHeader())).some((i) =>
      /pages\/002-1\.webp/.test(i),
    ),
  );
  // 欠けたリソースだけを取得できないものとして扱い、読み出しは止めない(8)
  const partial = inspectContainerManifest(missing, plainHeader());
  assert.ok(partial.value && partial.fatal.length === 0);
  assert.ok(!Object.hasOwn(partial.value.resources, "pages/002-1.webp"));
  // 不適合なエントリは除く
  const badEntry = manifest();
  (badEntry.resources["thumbs/001.webp"] as { size: unknown }).size = -1;
  const withoutBad = inspectContainerManifest(badEntry, plainHeader());
  assert.ok(withoutBad.value && withoutBad.fatal.length === 0);
  assert.ok(!Object.hasOwn(withoutBad.value.resources, "thumbs/001.webp"));

  const badDocument = manifest();
  badDocument.document.direction = "btt" as never;
  assert.match(
    issuesOf(validateContainerManifest(badDocument, plainHeader()))[0]!,
    /^document/,
  );

  const overlap = manifest();
  overlap.resources["pages/001.webp"].offset = 1000; // thumbs/001.webp [600, 1600) と重なる
  assert.ok(
    issuesOf(validateContainerManifest(overlap, plainHeader())).some((i) =>
      /重なって/.test(i),
    ),
  );
  // 重なりは検証ツールが報告するもので、読み込みは中止せず、エントリも外さない(5.2・8)
  const overlapRead = inspectContainerManifest(overlap, plainHeader());
  assert.ok(overlapRead.value && overlapRead.fatal.length === 0);
  assert.ok(Object.hasOwn(overlapRead.value.resources, "pages/001.webp"));
  assert.ok(Object.hasOwn(overlapRead.value.resources, "thumbs/001.webp"));

  const underHeader = manifest();
  underHeader.resources["thumbs/001.webp"].offset = 150; // manifest [100, 600) と重なる
  assert.ok(!validateContainerManifest(underHeader, plainHeader()).ok);
  assert.ok(inspectContainerManifest(underHeader, plainHeader()).value);

  // 長さ 0 の範囲を挟んでも、離れた範囲どうしの重なりを見落とさない
  const nested = manifest();
  nested.resources["pages/001.webp"] = {
    offset: 1600,
    size: 4000,
    type: "image/webp",
  };
  nested.resources["pages/002-1.webp"] = {
    offset: 2000,
    size: 0,
    type: "image/webp",
  };
  nested.resources["audio/full.m4a"].offset = 3000; // [1600, 5600) の中
  assert.ok(
    issuesOf(validateContainerManifest(nested, plainHeader())).some((i) =>
      /audio\/full\.m4a.*重なって/.test(i),
    ),
  );

  // ヘッダーと重なるエントリ(H を渡したとき)
  const inHeader = manifest();
  inHeader.resources["thumbs/001.webp"] = {
    offset: 60,
    size: 30,
    type: "image/webp",
  };
  assert.ok(validateContainerManifest(inHeader, plainHeader()).ok);
  assert.ok(!validateContainerManifest(inHeader, plainHeader(), 88).ok);

  // `__proto__` のようなメンバー名も、所有プロパティとして扱う
  const proto = JSON.parse(
    JSON.stringify(manifest()).replace(
      '"thumbs/001.webp":',
      '"__proto__":{"offset":80000,"size":10,"type":"image/png"},"thumbs/001.webp":',
    ),
  );
  const protoResult = validateContainerManifest(proto, plainHeader());
  assert.ok(
    protoResult.ok &&
      Object.hasOwn(protoResult.manifest.resources, "__proto__"),
  );
  const constructorRef = manifest();
  for (const page of constructorRef.document.pages)
    (page as SinglePageFace).image.thumbnail = "constructor";
  assert.ok(
    issuesOf(validateContainerManifest(constructorRef, plainHeader())).some(
      (i) => /constructor/.test(i),
    ),
  );

  // 文書の JSON Schema への違反は読み込みを止め、ほかの要件の違反は止めない(5.1)
  const outside = manifest();
  (outside.document.pages[0] as SinglePageFace).image.thumbnail =
    "https://example.com/t.webp";
  const outsideResult = inspectContainerManifest(outside, plainHeader());
  assert.equal(outsideResult.value, null);
  assert.match(outsideResult.fatal[0]?.path ?? "", /^document\.pages\[0\]/);
  const unreferenced = manifest();
  unreferenced.document.timelines![0]!.views = [{ start: 0, at: "p1" }];
  const kept = inspectContainerManifest(unreferenced, plainHeader());
  assert.ok(kept.value);
  assert.deepEqual(
    kept.partial.map((i) => i.path),
    ["document.timelines[0].views"],
  );
  assert.ok(!validateContainerManifest(unreferenced, plainHeader()).ok);
});

test("文書のリソース: 登場順に重複なく列挙する", () => {
  const doc = document();
  (doc.pages[0] as SinglePageFace).image.src = "thumbs/001.webp"; // サムネと同じ文字列 = 同じリソース
  // 連結面のページの画像と、src を持つトラックも数える
  doc.pages.push({
    id: "s1",
    spread: [
      {
        id: "p3",
        image: { src: "pages/003.webp", width: 100, height: 200 },
      },
      {
        id: "p4",
        image: {
          src: "pages/004.webp",
          width: 100,
          height: 200,
          thumbnail: "thumbs/004.webp",
        },
      },
    ],
  });
  doc.timelines![0]!.audio!.tracks = [
    { id: "dialog", src: "audio/dialog.m4a" },
    { id: "mob" },
  ];
  assert.deepEqual(
    documentResources(doc).map((r) => [r.ref, r.kind]),
    [
      ["thumbs/001.webp", "image"],
      ["pages/002-1.webp", "image"],
      ["pages/003.webp", "image"],
      ["thumbs/004.webp", "image"],
      ["pages/004.webp", "image"],
      ["audio/full.m4a", "audio"],
      ["audio/dialog.m4a", "audio"],
    ],
  );
});

test("一部だけの不適合: extras の不正は止めず、エントリの不正は重なりの検査に入れる", () => {
  // extras の不正は、それだけを使わない
  const odd = { ...manifest(), extras: 42 };
  const r = inspectContainerManifest(odd, plainHeader());
  assert.ok(r.value && r.fatal.length === 0);
  assert.equal(r.value.extras, undefined);
  assert.equal(r.partial.length, 1);
  // ほかのメンバーが不正なエントリも、格納範囲は重なりの検査に入れる(manifest は [100, 600))
  const overlapping = manifest();
  (overlapping.resources as Record<string, unknown>)["bad.webp"] = {
    offset: 200,
    size: 100,
    type: 42,
  };
  const o = inspectContainerManifest(overlapping, plainHeader());
  assert.ok(o.value && !Object.hasOwn(o.value.resources, "bad.webp"));
  assert.ok(o.partial.some((i) => /重なって/.test(i.message)));
  // 終わりが 2^53 を超えるエントリも、重なりは見落とさない
  (overlapping.resources as Record<string, unknown>)["bad.webp"] = {
    offset: 200,
    size: 9007199254740990,
    type: "image/webp",
  };
  const huge = inspectContainerManifest(overlapping, plainHeader());
  assert.ok(huge.value && !Object.hasOwn(huge.value.resources, "bad.webp"));
  assert.ok(huge.partial.some((i) => /重なって/.test(i.message)));
  // 本仕様が定めないメンバーは無視する
  const unknown = manifest();
  (unknown.resources["audio/full.m4a"] as Record<string, unknown>).future = 1;
  assert.ok(validateContainerManifest(unknown, plainHeader()).ok);
  // manifest の本仕様が定めないメンバーは、値を問わず検査しない(3.5)
  for (const member of [
    { future: 1 },
    { cover: "thumbs/001.webp" },
    { cover: "nope.webp" },
    { cover: "audio/full.m4a" },
    { cover: 42 },
  ]) {
    const read = inspectContainerManifest(
      { ...manifest(), ...member },
      plainHeader(),
    );
    assert.ok(read.value, JSON.stringify(member));
    assert.deepEqual(
      [...read.fatal, ...read.partial],
      [],
      JSON.stringify(member),
    );
  }
});

test("リソースの形式: 文書が参照する画像と音声の type が Coemic Document 1.0 の 3.7 の形式でなければ報告し、エントリは外さない", () => {
  assert.ok(isResourceMediaType("image", "image/WebP"));
  assert.ok(isResourceMediaType("audio", 'audio/mp4; codecs="mp4a.40.2"'));
  assert.ok(!isResourceMediaType("audio", "audio/mpeg"));
  assert.ok(!isResourceMediaType("image", "audio/mp4"));
  const m = manifest();
  m.resources["audio/full.m4a"].type = "audio/mpeg";
  m.resources["pages/001.webp"].type = "image/gif";
  const r = inspectContainerManifest(m, plainHeader());
  assert.ok(r.value && r.fatal.length === 0);
  assert.deepEqual(
    r.partial.map((i) => i.path),
    ['resources["pages/001.webp"].type', 'resources["audio/full.m4a"].type'],
  );
  assert.ok(Object.hasOwn(r.value.resources, "audio/full.m4a"));
  const shared = manifest();
  shared.document.timelines![0]!.audio!.mixes[0]!.src = "pages/001.webp";
  assert.deepEqual(
    inspectContainerManifest(shared, plainHeader()).partial.map((i) => i.path),
    ['resources["pages/001.webp"].type'],
  );
  // 文書が参照しないエントリの形式は問わない
  const extra = manifest();
  (extra.resources as Record<string, unknown>)["notes.txt"] = {
    offset: 80000,
    size: 10,
    type: "text/plain",
  };
  assert.ok(validateContainerManifest(extra, plainHeader()).ok);
});
