import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CoemicDocument,
  type ContinuousDocument,
  defaultMix,
  defaultTimeline,
  faceSize,
  focusRect,
  type LinkedFace,
  linkedFaceLayout,
  type PagedDocument,
  type PageFace,
  pageGroups,
  parseDocument,
  type Region,
  readDocument,
  readingForm,
  runText,
  type SinglePageFace,
  type View,
  validateDocument,
  viewTargets,
  workTitle,
} from "./document.ts";
import { shapeOutline } from "./shape.ts";

const minimal = (): PagedDocument => ({
  coemicDocument: "1.0",
  title: "作品",
  language: "ja",
  direction: "rtl",
  pages: [{ id: "p1", image: { src: "p1.webp", width: 100, height: 200 } }],
});

const full = (): PagedDocument => ({
  ...minimal(),
  entities: [{ id: "a", label: "A", kind: "character" }],
  credits: [{ role: "voice", name: "声優", for: ["a"] }],
  partOf: {
    title: "作品X",
    path: [{ position: 2, label: "第2巻" }, { position: 5 }],
  },
  pages: [
    {
      id: "p1",
      image: { src: "p1.webp", width: 100, height: 200 },
      textAreas: [
        {
          id: "b1",
          rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
          text: "本気",
          runs: [{ text: "本気", ruby: "マジ" }],
          from: "a",
        },
        { id: "b2", rect: { x: 0, y: 0, w: 1, h: 1 } },
      ],
    },
    {
      id: "p2",
      image: {
        width: 100,
        height: 200,
        tiles: [
          { src: "t1.webp", x: 0, y: 0, width: 100, height: 120 },
          { src: "t2.webp", x: 0, y: 120, width: 100, height: 80 },
        ],
      },
    },
  ],
  timelines: [
    {
      id: "tl",
      duration: 15,
      views: [
        { start: 0, at: "p1" },
        { start: 10, at: "p2" },
      ],
      cues: [
        { id: "c1", start: 1, duration: 2, targets: ["p1.b1"], track: "t1" },
      ],
      audio: {
        mixes: [
          { id: "m1", label: "A", src: "a.m4a", default: true, tracks: ["t1"] },
        ],
        tracks: [{ id: "t1", label: "T", src: "t.m4a" }],
      },
    },
  ],
});

/** 2ページの連結面(rtl)を2番目に置いた文書 */
const withLinked = (): PagedDocument => {
  const doc = full();
  doc.pages[1] = {
    id: "s1",
    spread: [
      { id: "p2", image: { src: "p2.webp", width: 100, height: 200 } },
      { id: "p3", image: { src: "p3.webp", width: 120, height: 200 } },
    ],
    textAreas: [
      // ページの境目をまたぐ文字。面全体の正規化座標で書く
      { id: "b1", rect: { x: 0.4, y: 0.1, w: 0.2, h: 0.1 }, text: "ドン" },
    ],
  };
  doc.timelines![0]!.views = [
    { start: 0, at: "p1" },
    { start: 10, at: "p2" },
    { start: 12, at: "p3" },
  ];
  doc.timelines![0]!.cues!.push({
    id: "c2",
    start: 11,
    duration: 1,
    targets: ["s1.b1"],
  });
  return doc;
};

const continuous = (): ContinuousDocument => ({
  coemicDocument: "1.0",
  title: "縦読み",
  language: "ja",
  direction: "ttb",
  continuous: {
    id: "c1",
    image: {
      width: 800,
      height: 6000,
      tiles: [
        { src: "c/1.webp", x: 0, y: 0, width: 800, height: 3000 },
        { src: "c/2.webp", x: 0, y: 3000, width: 800, height: 3000 },
      ],
    },
    textAreas: [{ id: "b1", rect: { x: 0.1, y: 0.5, w: 0.2, h: 0.01 } }],
  },
  timelines: [
    {
      id: "tl",
      duration: 30000,
      views: [
        { start: 0, at: { offset: 0 } },
        { start: 10000, at: { offset: 0.4 } },
        { start: 20000, at: { offset: 1 } },
      ],
      cues: [{ id: "u1", start: 9000, duration: 2000, targets: ["c1.b1"] }],
      audio: { mixes: [{ id: "full", src: "audio/full.m4a" }] },
    },
  ],
});

const issuesOf = (doc: unknown): string[] => {
  const r = validateDocument(doc);
  return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
};

/** 配列の要素を取り出す(無ければテストの失敗) */
function nth<T>(items: readonly T[] | undefined, i: number): T {
  const item = items?.[i];
  assert.ok(item !== undefined, `要素 ${i} がありません`);
  return item;
}

const single = (face: PageFace): SinglePageFace => {
  assert.ok(face.spread == null, "1ページの面ではありません");
  return face;
};
const linked = (face: PageFace): LinkedFace => {
  assert.ok(face.spread != null, "連結面ではありません");
  return face;
};

test("最小の文書・充実した文書・連結面と連続表示の文書が適合する", () => {
  assert.deepEqual(issuesOf(minimal()), []);
  assert.deepEqual(issuesOf(full()), []);
  assert.deepEqual(issuesOf(withLinked()), []);
  assert.deepEqual(issuesOf(continuous()), []);
});

test("形式の宣言: 無い・形式違い・未知のメジャーは拒否、未知のマイナーは受け入れる", () => {
  assert.match(
    nth(issuesOf({ ...minimal(), coemicDocument: undefined }), 0),
    /形式の宣言/,
  );
  assert.match(
    nth(issuesOf({ ...minimal(), coemicDocument: "1" }), 0),
    /形式の宣言/,
  );
  assert.match(
    nth(issuesOf({ ...minimal(), coemicDocument: "2.0" }), 0),
    /対応していない/,
  );
  assert.deepEqual(issuesOf({ ...minimal(), coemicDocument: "1.7" }), []);
  // メジャーもマイナーも先頭に 0 を付けない
  for (const bad of ["01.0", "1.00", "1.07"]) {
    assert.match(
      nth(issuesOf({ ...minimal(), coemicDocument: bad }), 0),
      /形式の宣言/,
      bad,
    );
  }
  assert.deepEqual(issuesOf({ ...minimal(), coemicDocument: "1.10" }), []);
});

test("値が固定されたメンバーの仕様外の値は不適合、値を拡張できるメンバーの未知の値は適合", () => {
  assert.equal(issuesOf({ ...minimal(), direction: "btt" }).length, 1);
  const doc = withLinked();
  linked(nth(doc.pages, 1)).direction = "btt" as never;
  assert.equal(issuesOf(doc).length, 1);
  const doc2 = full();
  single(nth(doc2.pages, 0)).layout = "weird";
  single(nth(doc2.pages, 0)).role = "x-bonus";
  nth(doc2.entities, 0).kind = "com.example.robot";
  nth(doc2.credits, 0).role = "com.example.foley";
  assert.deepEqual(issuesOf(doc2), []);
});

test("未知のメンバーは保持される", () => {
  const doc = parseDocument({
    ...minimal(),
    futureMember: 1,
    $schema: 1,
    extras: { markers: [] },
  }) as CoemicDocument & { futureMember?: number; $schema?: unknown };
  assert.equal(doc.futureMember, 1);
  assert.equal(doc.$schema, 1);
  assert.deepEqual(doc.extras, { markers: [] });
});

test("最上位は pages か continuous のどちらか一方だけを持つ", () => {
  const { continuous: face } = continuous();
  assert.match(
    nth(issuesOf({ ...minimal(), continuous: face }), 0),
    /一方だけ/,
  );
  const { pages: _, ...none } = minimal();
  assert.ok(issuesOf(none).length > 0);
  assert.ok(issuesOf({ ...minimal(), pages: [] }).length > 0);
});

test("面の種類: image を持てば1ページの面、spread を持てば連結面。両方は書けない", () => {
  const doc = withLinked();
  const face = linked(nth(doc.pages, 1));
  (face as { image?: unknown }).image = { src: "x.webp", width: 1, height: 1 };
  assert.match(nth(issuesOf(doc), 0), /一方だけ/);
  // 連結面は2ページ以上
  const doc2 = withLinked();
  linked(nth(doc2.pages, 1)).spread.pop();
  assert.match(nth(issuesOf(doc2), 0), /pages\[1\]\.spread/);
  // どちらも無い面
  const doc3 = full();
  delete (doc3.pages[0] as { image?: unknown }).image;
  assert.match(nth(issuesOf(doc3), 0), /pages\[0\]\.image/);
});

test("参照整合性: from / for / targets / track / mixes.tracks", () => {
  const doc = full();
  nth(nth(doc.pages, 0).textAreas, 0).from = "nobody";
  nth(doc.credits, 0).for = ["nobody"];
  const tl = nth(doc.timelines, 0);
  nth(tl.cues, 0).targets = ["p1.b9", "p9.b1"];
  nth(tl.cues, 0).track = "t9";
  nth(tl.audio?.mixes, 0).tracks = ["t9"];
  const issues = issuesOf(doc);
  assert.equal(issues.length, 6, issues.join("\n"));
  // 複合識別子の形でない targets は JSON Schema の違反
  const doc2 = full();
  nth(nth(doc2.timelines, 0).cues, 0).targets = ["b1"];
  assert.match(nth(issuesOf(doc2), 0), /複合識別子/);
});

test("識別子: 形式と一意性", () => {
  const doc = full();
  nth(nth(doc.pages, 0).textAreas, 1).id = "b1";
  assert.match(nth(issuesOf(doc), 0), /重複/);
  const doc2 = full();
  nth(doc2.pages, 0).id = "p.1";
  assert.ok(issuesOf(doc2).some((i) => /識別子の形式/.test(i)));
  const doc3 = full();
  nth(doc3.pages, 1).textAreas = [
    { id: "b1", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ]; // 別の面なら同じ id でよい
  assert.deepEqual(issuesOf(doc3), []);
  // 連結面のページの識別子は面の識別子と同じ名前空間
  const doc4 = withLinked();
  nth(linked(nth(doc4.pages, 1)).spread, 1).id = "p1";
  assert.ok(issuesOf(doc4).some((i) => /重複しています: p1/.test(i)));
  const doc5 = withLinked();
  nth(linked(nth(doc5.pages, 1)).spread, 1).id = "s1";
  assert.ok(issuesOf(doc5).some((i) => /重複しています: s1/.test(i)));
});

test("ビュー: 先頭は 0・start は直前より大きい・duration の内側", () => {
  const doc = full();
  nth(nth(doc.timelines, 0).views, 0).start = 1;
  assert.match(nth(issuesOf(doc), 0), /先頭のビュー/);
  const doc2 = full();
  nth(nth(doc2.timelines, 0).views, 1).start = 0;
  assert.match(nth(issuesOf(doc2), 0), /直前のビューの start より大きく/);
  const doc3 = full();
  nth(nth(doc3.timelines, 0).views, 1).start = 15;
  assert.match(nth(issuesOf(doc3), 0), /duration より小さく/);
});

test("ビュー: 面は読み順に進み、すべての面が指される", () => {
  const doc = full();
  nth(doc.timelines, 0).views = [
    { start: 0, at: "p2" },
    { start: 10, at: "p1" },
  ];
  assert.ok(issuesOf(doc).some((i) => /前へ戻って/.test(i)));
  const doc2 = full();
  nth(doc2.timelines, 0).views = [{ start: 0, at: "p1" }];
  assert.match(nth(issuesOf(doc2), 0), /どのビューからも指されていない/);
  const doc3 = full();
  nth(doc3.timelines, 0).views = [{ start: 0, at: "p9" }];
  assert.ok(issuesOf(doc3).some((i) => /存在しない面/.test(i)));
  // 同じ面を続けて指してよい
  const doc4 = full();
  nth(doc4.timelines, 0).views = [
    { start: 0, at: "p1" },
    { start: 5, at: "p1" },
    { start: 10, at: "p2" },
  ];
  assert.deepEqual(issuesOf(doc4), []);
  // ページ送りの文書のビューは面の中の位置を書けない(JSON Schema の違反)
  const doc5 = full();
  nth(nth(doc5.timelines, 0).views, 1).at = { offset: 0.5 };
  assert.ok(readDocument(doc5).ok === false);
});

test("ビュー: 連結面はページの識別子で指し、どのページも指される", () => {
  const doc = withLinked();
  const tl = nth(doc.timelines, 0);
  tl.views = [
    { start: 0, at: "p1" },
    { start: 10, at: "s1" },
  ];
  assert.ok(issuesOf(doc).some((i) => /ページの識別子で指さなければ/.test(i)));
  tl.views = [
    { start: 0, at: "p1" },
    { start: 10, at: "p2" },
  ];
  assert.ok(
    issuesOf(doc).some((i) => /指されていない面かページがあります: p3/.test(i)),
  );
  // 同じ連結面のページは、どの順に何度指してもよい
  tl.views = [
    { start: 0, at: "p1" },
    { start: 10, at: "p3" },
    { start: 11, at: "p2" },
    { start: 12, at: "p3" },
  ];
  assert.deepEqual(issuesOf(doc), []);
});

test("ビュー: 連続表示の文書は offset で書き、offset は戻らない", () => {
  const doc = continuous();
  const tl = nth(doc.timelines, 0);
  nth(tl.views, 2).at = { offset: 0.2 };
  assert.match(nth(issuesOf(doc), 0), /offset が前へ戻って/);
  // 識別子の形は書けない(JSON Schema の違反)
  nth(tl.views, 2).at = "c1";
  assert.ok(readDocument(doc).ok === false);
  // ttb 以外の向きでもよい
  const doc2 = continuous();
  doc2.direction = "rtl";
  assert.deepEqual(issuesOf(doc2), []);
});

test("連続表示の面の未知の spread は無視する", () => {
  const doc = continuous();
  (doc.continuous as { spread?: unknown }).spread = {};
  assert.deepEqual(issuesOf(doc), []);
  assert.deepEqual(faceSize(doc.continuous, doc.direction), {
    width: 800,
    height: 6000,
  });
});

test("時間は整数のミリ秒", () => {
  const doc = full();
  nth(nth(doc.timelines, 0).views, 1).start = 10.5;
  assert.equal(issuesOf(doc).length, 1);
  const doc2 = full();
  nth(nth(doc2.timelines, 0).cues, 0).duration = 1.5;
  assert.equal(issuesOf(doc2).length, 1);
});

test("tiles: 画像を過不足なく覆う", () => {
  const doc = full();
  const tiles = single(nth(doc.pages, 1)).image.tiles!;
  nth(tiles, 1).height = 70; // 隙間
  assert.match(nth(issuesOf(doc), 0), /過不足/);
  nth(tiles, 1).height = 90; // はみ出し
  assert.ok(issuesOf(doc).some((i) => /はみ出し/.test(i)));
  tiles[1] = { src: "t2.webp", x: 0, y: 100, width: 100, height: 100 }; // 重なり
  assert.ok(issuesOf(doc).some((i) => /重なって/.test(i)));
  // 連結面のページの画像にも同じ規則が掛かる
  const doc2 = withLinked();
  nth(linked(nth(doc2.pages, 1)).spread, 0).image = {
    width: 100,
    height: 200,
    tiles: [{ src: "a.webp", x: 0, y: 0, width: 100, height: 100 }],
  };
  assert.match(nth(issuesOf(doc2), 0), /spread\[0\]\.image\.tiles/);
});

test("画像には src か tiles が必要。ミックスの src は必須、トラックの src は任意", () => {
  const doc = minimal();
  single(nth(doc.pages, 0)).image = { width: 1, height: 1 };
  assert.equal(issuesOf(doc).length, 1);
  const doc2 = full();
  delete (nth(nth(doc2.timelines, 0).audio?.mixes, 0) as { src?: string }).src;
  assert.match(nth(issuesOf(doc2), 0), /mixes\[0\]\.src/);
  // src の無いトラックは、ミックスとキューから参照できる
  const doc3 = full();
  delete nth(nth(doc3.timelines, 0).audio?.tracks, 0).src;
  assert.deepEqual(issuesOf(doc3), []);
});

test("タイムライン: 音声を持たなくてよい。既定は default か先頭", () => {
  const doc = full();
  const tl = nth(doc.timelines, 0);
  delete tl.audio;
  delete nth(tl.cues, 0).track; // トラックが無くなるので参照も外す
  assert.deepEqual(issuesOf(doc), []);

  const doc2 = full();
  doc2.timelines!.push({ ...nth(doc2.timelines, 0), id: "tl2", default: true });
  assert.equal(defaultTimeline(doc2)?.id, "tl2");
  assert.deepEqual(issuesOf(doc2), []);
  nth(doc2.timelines, 0).default = true;
  assert.match(nth(issuesOf(doc2), 0), /2つ以上/);
});

test("runs: text が必須で、連結が一致する", () => {
  const doc = full();
  const area = nth(nth(doc.pages, 0).textAreas, 0);
  area.text = "本気で";
  assert.match(nth(issuesOf(doc), 0), /一致しません/);
  delete area.text;
  assert.match(nth(issuesOf(doc), 0), /text も必要/);
  // runs に text が要ることは JSON Schema の範囲
  assert.equal(readDocument(doc).ok, false);
});

test("runs: 注記の無い断片は裸の文字列で書ける(連結は両形をまたぐ)", () => {
  const doc = full();
  const area = nth(nth(doc.pages, 0).textAreas, 0);
  area.text = "本気で行くぞ";
  area.runs = [{ text: "本気", ruby: "マジ" }, "で行くぞ"];
  assert.deepEqual(issuesOf(doc), []);
  area.runs = ["本気", "で行くぞ"];
  assert.deepEqual(issuesOf(doc), []);
  area.runs = ["本気", "で行く"];
  assert.match(nth(issuesOf(doc), 0), /一致しません/);
});

test("runs: 圏点の記号は1文字。ルビと同時に持ってもよい", () => {
  const doc = full();
  const area = nth(nth(doc.pages, 0).textAreas, 0);
  area.text = "絶対に負けない";
  area.runs = [{ text: "絶対", emphasis: "・" }, "に負けない"];
  assert.deepEqual(issuesOf(doc), []);
  area.runs = [{ text: "絶対", ruby: "ぜったい", emphasis: "◎" }, "に負けない"];
  assert.deepEqual(issuesOf(doc), []);
  area.runs = [{ text: "絶対", emphasis: "・・" }, "に負けない"];
  assert.match(nth(issuesOf(doc), 0), /1文字/);
  area.runs = [{ text: "絶対", emphasis: "" }, "に負けない"];
  assert.match(nth(issuesOf(doc), 0), /1文字/);
  // 1 文字は拡張書記素クラスタ 1 つ(異体字セレクタ付きの記号も 1 文字)
  area.runs = [{ text: "絶対", emphasis: "☀️" }, "に負けない"];
  assert.deepEqual(issuesOf(doc), []);
});

test("runText: 裸の文字列でも RunSpan でも描かれている文字を返す", () => {
  assert.equal(runText("に負けない"), "に負けない");
  assert.equal(runText({ text: "絶対", ruby: "ぜったい" }), "絶対");
  assert.equal(runText({ text: "絶対", emphasis: "・" }), "絶対");
});

test("shape: SVG の path data。rect は外接矩形と面の 1 px 以内で一致する", () => {
  const doc = full();
  const face = nth(doc.pages, 0); // 100 × 200 px
  const area = nth(face.textAreas, 0); // rect は { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }
  for (const ok of [
    "M0.1 0.1 L0.3 0.1 L0.3 0.2 L0.1 0.2 Z",
    "m0.1,0.1 h0.2 v0.1 h-0.2 z", // 相対座標と H・V
    "M.1.1H.3V.2H.1Z", // 区切りを省いた数値
    // 曲線。外接矩形は制御点(y 0.0833…)でなく線(y 0.1)を囲む
    "M0.1 0.15 C0.1 0.0833333 0.3 0.0833333 0.3 0.15 S0.1 0.2166667 0.1 0.15 Z",
    "M0.1 0.15 A0.1 0.05 0 1 1 0.3 0.15 A0.1 0.05 0 1 1 0.1 0.15 Z", // 円弧
    "M0.1 0.15 a.1.05 0 110.2 0 a.1.05 0 11-.2 0z", // フラグの区切りの省略
    // 穴は逆向きの輪郭で表す
    "M0.1 0.1 H0.3 V0.2 H0.1 Z M0.15 0.12 V0.18 H0.25 V0.12 Z",
    "M0.1 0.1 Q0.2 0.3 0.3 0.1 Z M0.1 0.1 L0.3 0.1 L0.3 0.2 L0.1 0.2 Z",
    // 許容差の内(x は 0.01 = 1 px、y は 0.005 = 1 px まで)
    "M0.11 0.105 L0.29 0.105 L0.29 0.195 L0.11 0.195 Z",
  ]) {
    area.shape = ok;
    assert.deepEqual(issuesOf(doc), [], ok);
  }
  for (const bad of [
    "",
    "L0.1 0.1 L0.3 0.2 Z", // M で始まらない
    "M0.1 0.1 L0.3 0.2 Z L", // 引数の無いコマンド
    "M0.1 0.1 L0.3 0.1, L0.3 0.2 Z", // コマンドの前のカンマ
    "M,0.1 0.1 L0.3 0.2", // コマンドの直後のカンマ
    "M0.1 0.1 L0.3 0.1 0.3", // 組が欠けている
    "M0.1 0.1 A0.1 0.1 0 2 1 0.3 0.2 Z", // フラグは 0 か 1
    "M0.1 0.1 A-0.1 0.1 0 0 1 0.3 0.2 Z", // 半径は符号を持てない
    "M0.1 0.1 L0.3 0.1 L0.3 0.2 L0.1 0.2 Z <svg/>",
    "M0.1 0.1 L0.3 0.1 L0.3 0.2 L0.1 0.2 Z　", // 空白は SVG の4文字だけ
    // 塗る範囲が空(1本の直線・打ち消し合う2つの輪郭)
    "M0.1 0.1 L0.3 0.2",
    "M0.1 0.1 L0.2 0.15 L0.3 0.2 Z",
    "M0.1 0.1 H0.3 V0.2 H0.1 Z M0.1 0.1 V0.2 H0.3 V0.1 Z",
    // 外接矩形が 1 px を超えてずれる
    "M0.12 0.1 L0.3 0.1 L0.3 0.2 L0.12 0.2 Z",
  ]) {
    area.shape = bad;
    assert.equal(issuesOf(doc).length, 1, JSON.stringify(bad));
  }
  // 区画の shape にも同じ規則が掛かる
  delete area.shape;
  face.regions = [
    {
      id: "f1",
      kind: "balloon",
      rect: { x: 0, y: 0, w: 0.5, h: 0.5 },
      shape: "M0 0 L1 0 L1 1 Z",
    },
  ];
  assert.match(nth(issuesOf(doc), 0), /regions\[0\]\.rect/);
  nth(face.regions, 0).shape = "M0 0 L0.25 0.25 L0.5 0.5 Z";
  assert.match(nth(issuesOf(doc), 0), /regions\[0\]\.shape/);
});

test("shape: 許容差は面の大きさで決まる(連結面は全体の大きさ)", () => {
  const doc = withLinked(); // s1 は 220 × 200 px
  const area = nth(nth(doc.pages, 1).textAreas, 0); // { x: 0.4, y: 0.1, w: 0.2, h: 0.1 }
  // x の差 0.004 は 220 px の面で 0.88 px
  area.shape = "M0.404 0.1 H0.6 V0.2 H0.404 Z";
  assert.deepEqual(issuesOf(doc), []);
  // x の差 0.005 は 1.1 px
  area.shape = "M0.405 0.1 H0.6 V0.2 H0.405 Z";
  assert.match(nth(issuesOf(doc), 0), /rect/);
});

test("連結面: 並びは向きで決まり、直交する辺は揃える", () => {
  const face = linked(nth(withLinked().pages, 1));
  // rtl: 先頭のページが右端
  assert.deepEqual(
    linkedFaceLayout(face, "rtl").pages.map((p) => [p.page.id, p.x, p.y]),
    [
      ["p2", 120, 0],
      ["p3", 0, 0],
    ],
  );
  assert.deepEqual(faceSize(face, "rtl"), { width: 220, height: 200 });
  // ltr: 先頭のページが左端
  assert.deepEqual(
    linkedFaceLayout(face, "ltr").pages.map((p) => p.x),
    [0, 100],
  );
  // 面の direction が文書の direction より優先する。ttb は上端から
  const vertical: LinkedFace = {
    ...face,
    direction: "ttb",
    spread: face.spread.map((p) => ({
      ...p,
      image: { ...p.image, width: 100 },
    })),
  };
  assert.deepEqual(
    linkedFaceLayout(vertical, "rtl").pages.map((p) => [p.x, p.y]),
    [
      [0, 0],
      [0, 200],
    ],
  );
  assert.deepEqual(faceSize(vertical, "rtl"), { width: 100, height: 400 });

  // 横の連結では高さ、縦の連結では幅が揃っていなければならない
  const doc = withLinked();
  nth(linked(nth(doc.pages, 1)).spread, 1).image.height = 210;
  assert.match(nth(issuesOf(doc), 0), /spread\[1\]\.image\.height/);
  const doc2 = withLinked();
  linked(nth(doc2.pages, 1)).direction = "ttb";
  assert.match(nth(issuesOf(doc2), 0), /spread\[1\]\.image\.width/);
  // ttb の文書にも連結面を書ける
  const doc3 = withLinked();
  doc3.direction = "ttb";
  linked(nth(doc3.pages, 1)).direction = "rtl";
  assert.deepEqual(issuesOf(doc3), []);
});

test("区画: コマもフキダシも同じ区切りとして書ける", () => {
  const doc = full();
  const face = nth(doc.pages, 0);
  face.regions = [
    { id: "pn1", kind: "panel", rect: { x: 0, y: 0, w: 1, h: 0.5 } },
    { id: "f1", kind: "balloon", rect: { x: 0.05, y: 0.05, w: 0.4, h: 0.2 } },
  ];
  nth(face.textAreas, 0).in = ["f1", "pn1"];
  nth(face.textAreas, 1).in = ["f1"];
  assert.deepEqual(issuesOf(doc), []);
});

test("区画: 網羅も重なりの禁止も要求しない", () => {
  const doc = full();
  nth(doc.pages, 0).regions = [
    { id: "pn1", kind: "panel", rect: { x: 0, y: 0, w: 0.6, h: 0.4 } },
    { id: "pn2", kind: "panel", rect: { x: 0.4, y: 0.3, w: 0.5, h: 0.4 } },
  ];
  assert.deepEqual(issuesOf(doc), []);
});

test("区画: id は文字領域と同じ名前空間、in は同じ面の区画を指す", () => {
  const doc = full();
  nth(doc.pages, 0).regions = [
    { id: "b1", kind: "balloon", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  assert.match(nth(issuesOf(doc), 0), /文字領域と識別子が重複/);
  const doc2 = full();
  nth(doc2.pages, 0).regions = [
    { id: "f1", kind: "balloon", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  nth(doc2.pages, 1).textAreas = [
    { id: "b9", rect: { x: 0, y: 0, w: 1, h: 1 }, in: ["f1"] }, // 別の面の区画
  ];
  assert.match(nth(issuesOf(doc2), 0), /存在しない区画/);
});

test("区画: 同じ kind の並び順は文字領域の読み順と食い違えない", () => {
  const doc = full();
  const face = nth(doc.pages, 0);
  face.regions = [
    { id: "f1", kind: "balloon", rect: { x: 0, y: 0, w: 0.4, h: 0.4 } },
    { id: "f2", kind: "balloon", rect: { x: 0.5, y: 0, w: 0.4, h: 0.4 } },
  ];
  nth(face.textAreas, 0).in = ["f2"];
  nth(face.textAreas, 1).in = ["f1"];
  assert.match(nth(issuesOf(doc), 0), /並び順/);
  const doc2 = full();
  const face2 = nth(doc2.pages, 0);
  face2.regions = [
    { id: "f1", kind: "balloon", rect: { x: 0, y: 0, w: 0.4, h: 0.4 } },
    { id: "pn1", kind: "panel", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  nth(face2.textAreas, 0).in = ["f1", "pn1"];
  assert.deepEqual(issuesOf(doc2), []);
});

test("区画: kind は必須で、未知の値は不適合にしない", () => {
  const doc = full();
  (doc.pages[0] as { regions?: unknown }).regions = [
    { id: "x1", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  assert.ok(issuesOf(doc).length > 0);
  const doc2 = full();
  nth(doc2.pages, 0).regions = [
    { id: "x1", kind: "margin", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  assert.deepEqual(issuesOf(doc2), []);
});

/** 1番目の面に区画を置き、ビューを差し替えた文書 */
function withViews(regions: Region[], views: View[]): PagedDocument {
  const doc = full();
  doc.pages = doc.pages.map((p, i) => (i === 0 ? { ...p, regions } : p));
  doc.timelines = doc.timelines?.map((t) => ({ ...t, views }));
  return doc;
}

test("ビューの focus: 区画か矩形で範囲を書き、区画は面のものを指す", () => {
  const regions: Region[] = [
    { id: "pn1", kind: "panel", rect: { x: 0, y: 0, w: 1, h: 0.5 } },
    { id: "pn2", kind: "margin", rect: { x: 0.5, y: 0.4, w: 0.5, h: 0.6 } },
  ];
  const doc = withViews(regions, [
    { start: 0, at: "p1", focus: { regions: ["pn1", "pn2"] } },
    { start: 4, at: "p1", focus: { rect: { x: 0.2, y: 0.5, w: 0.3, h: 0.2 } } },
    { start: 6, at: "p1" },
    { start: 10, at: "p2" },
  ]);
  assert.deepEqual(issuesOf(doc), []);
  assert.deepEqual(focusRect({ regions: ["pn1", "pn2"] }, regions), {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
  assert.deepEqual(
    focusRect({ regions: ["pn1"], rect: { x: 0, y: 0, w: 0.1, h: 0.1 } }, []),
    { x: 0, y: 0, w: 0.1, h: 0.1 },
  );

  // regions と rect のどちらも無い・幅が 0 は JSON Schema の違反
  const empty = withViews(regions, [
    { start: 0, at: "p1", focus: {} },
    { start: 2, at: "p1", focus: { rect: { x: 0, y: 0, w: 0, h: 0.5 } } },
    { start: 10, at: "p2" },
  ]);
  assert.deepEqual(
    issuesOf(empty).map((m) => m.split(":")[0]),
    ["timelines[0].views[0].focus", "timelines[0].views[1].focus.rect.w"],
  );
  const bad = withViews(regions.slice(0, 1), [
    { start: 4, at: "p1", focus: { regions: ["pn9"] } },
    // 別の面の区画は指せない
    { start: 10, at: "p2", focus: { regions: ["pn1"] } },
  ]);
  nth(nth(bad.timelines, 0).views, 0).start = 0;
  assert.deepEqual(
    issuesOf(bad).map((m) => m.split(":")[0]),
    [
      "timelines[0].views[0].focus.regions[0]",
      "timelines[0].views[1].focus.regions[0]",
    ],
  );
  // 連結面のページを指すビューは、その連結面の区画を指す
  const doc2 = withLinked();
  nth(doc2.pages, 1).regions = [
    { id: "pn1", kind: "panel", rect: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  nth(nth(doc2.timelines, 0).views, 2).focus = { regions: ["pn1"] };
  assert.deepEqual(issuesOf(doc2), []);
});

test("partOf: title 必須、path の各階層は position か label", () => {
  const doc = full();
  doc.partOf = { title: "", path: [{}] } as never;
  assert.equal(issuesOf(doc).length, 2);
});

test("導出規則: 読み上げテキスト・既定ミックス・作品名", () => {
  assert.equal(
    readingForm({
      text: "本気で行くぞ",
      runs: [{ text: "本気", ruby: "マジ" }, "で行くぞ"],
    }),
    "マジで行くぞ",
  );
  // 圏点は強調であって読む文字ではないので、読み上げテキストに影響しない
  assert.equal(
    readingForm({
      text: "絶対に負けない",
      runs: [{ text: "絶対", emphasis: "・" }, "に負けない"],
    }),
    "絶対に負けない",
  );
  assert.equal(readingForm({ text: "一途" }), "一途");
  assert.equal(readingForm({}), "");
  assert.equal(
    defaultMix({
      mixes: [
        { id: "a", src: "a" },
        { id: "b", src: "b", default: true },
      ],
    }).id,
    "b",
  );
  assert.equal(
    workTitle({ title: "決戦", partOf: { title: "作品X" } }),
    "作品X",
  );
  assert.equal(workTitle({ title: "読み切り" }), "読み切り");
});

test("見開き表示の組: 連結面と single は単独、ほかは先頭から2つずつ", () => {
  const page = (id: string, layout?: string): SinglePageFace => ({
    id,
    image: { src: `${id}.webp`, width: 1, height: 1 },
    ...(layout ? { layout } : {}),
  });
  const spread: LinkedFace = {
    id: "s",
    spread: [
      { id: "s1", image: { src: "s1.webp", width: 1, height: 1 } },
      { id: "s2", image: { src: "s2.webp", width: 1, height: 1 } },
    ],
  };
  const ids = (groups: PageFace[][]) => groups.map((g) => g.map((f) => f.id));
  // 表紙だけ single にした文書
  assert.deepEqual(
    ids(pageGroups([page("c", "single"), page("a"), page("b"), page("d")])),
    [["c"], ["a", "b"], ["d"]],
  );
  // 相手が来る前に単独の組が来たら、待っていた面も単独になる
  assert.deepEqual(ids(pageGroups([page("a"), spread, page("b"), page("d")])), [
    ["a"],
    ["s"],
    ["b", "d"],
  ]);
  // 未知の layout は single
  assert.deepEqual(
    ids(pageGroups([page("a"), page("b", "x-wide"), page("c")])),
    [["a"], ["b"], ["c"]],
  );
  // ビューが指せるのは1ページの面と連結面のページ
  assert.deepEqual(
    [...viewTargets([page("a"), spread])],
    [
      ["a", { face: 0, page: null }],
      ["s1", { face: 1, page: 0 }],
      ["s2", { face: 1, page: 1 }],
    ],
  );
});

test("リソースの参照: 小文字の英数字・_・- のセグメントを . と / でつないだ相対参照だけ", () => {
  const doc = minimal();
  const image = single(nth(doc.pages, 0)).image;
  for (const ok of ["p1.webp", "pages/001.webp", "a_b-c/d.e.webp", "x"]) {
    image.src = ok;
    assert.deepEqual(issuesOf(doc), [], ok);
  }
  for (const bad of [
    "",
    "P1.webp", // 大文字
    "画像/1.webp",
    "./p1.webp",
    "../p1.webp",
    "/p1.webp",
    "pages//p1.webp",
    "pages/",
    "a..b",
    ".webp",
    "https://example.com/p1.webp",
    "data:image/webp;base64,AAAA",
    "p%201.webp",
    "a b.webp",
  ]) {
    image.src = bad;
    assert.equal(issuesOf(doc).length, 1, bad);
  }
  // Windows の予約名は違反ではなく警告
  image.src = "con.webp";
  const r = validateDocument(doc);
  assert.ok(r.ok);
  assert.deepEqual(
    r.warnings.map((w) => w.path),
    ["pages[0].image.src"],
  );
  image.src = "pages/lpt1/a.webp";
  assert.equal(validateDocument(doc).warnings.length, 1);
  image.src = "console.webp";
  assert.equal(validateDocument(doc).warnings.length, 0);
});

test("言語・日時: 規格の書式どおりに検査する", () => {
  for (const tag of ["ja", "ja-JP", "x-private", "i-klingon", "zh-Hant-TW"])
    assert.deepEqual(issuesOf({ ...minimal(), language: tag }), [], tag);
  assert.equal(issuesOf({ ...minimal(), language: "en-a" }).length, 1);
  // RFC 3339 の T と Z は小文字でもよい。0 年は閏年
  for (const ok of [
    "2024-02-29T12:00:00Z",
    "2026-01-01t00:00:00.5z",
    "0000-02-29T00:00:00Z",
  ])
    assert.deepEqual(issuesOf({ ...minimal(), modified: ok }), [], ok);
  for (const bad of ["2026-13-40T25:61:61Z", "2025-02-29T00:00:00Z"])
    assert.equal(issuesOf({ ...minimal(), modified: bad }).length, 1, bad);
  // 実在しない日時は JSON Schema の範囲の外(形式は合っている)
  assert.equal(
    readDocument({ ...minimal(), modified: "2025-02-29T00:00:00Z" }).ok,
    true,
  );

  // キューの終わりはタイムラインの duration を超えない
  const q = full();
  const cue = nth(nth(q.timelines, 0).cues, 0);
  cue.start = 14;
  assert.match(nth(issuesOf(q), 0), /duration/);
  cue.duration = 1;
  assert.deepEqual(issuesOf(q), []);
});

test("readDocument は JSON Schema までを見て、ほかの要件の違反では止めない", () => {
  const doc = full();
  nth(doc.timelines, 0).views = [{ start: 5, at: "p9" }];
  assert.equal(readDocument(doc).ok, true);
  assert.equal(validateDocument(doc).ok, false);
  assert.equal(readDocument({ ...minimal(), title: "" }).ok, false);
});

test("空の配列とタイル: オブジェクトの配列は空でよく、識別子の配列は 1 件以上。タイルは誤差なく面積を比べる", () => {
  const doc = full();
  const timeline = nth(doc.timelines, 0);
  const audio = timeline.audio;
  assert.ok(audio);
  delete nth(audio.mixes, 0).tracks;
  audio.tracks = [];
  timeline.cues = [];
  doc.credits = [];
  doc.rights = [];
  nth(doc.pages, 1).textAreas = [];
  nth(doc.pages, 1).regions = [];
  const area = nth(nth(doc.pages, 0).textAreas, 1);
  area.text = "";
  area.runs = [];
  assert.deepEqual(issuesOf(doc), []);
  area.in = [];
  assert.match(nth(issuesOf(doc), 0), /textAreas\[1\]\.in/);
  delete area.in;
  nth(audio.mixes, 0).tracks = [];
  assert.match(nth(issuesOf(doc), 0), /mixes\[0\]\.tracks/);
  delete nth(audio.mixes, 0).tracks;
  timeline.cues = [{ id: "c1", start: 1, duration: 2, targets: [] }];
  assert.match(nth(issuesOf(doc), 0), /cues\[0\]\.targets/);
  timeline.cues = [];
  doc.credits = [{ role: "voice", name: "声優", for: [] }];
  assert.match(nth(issuesOf(doc), 0), /credits\[0\]\.for/);
  doc.credits = [];

  // 1 画素の隙間を、面積の丸めで見落とさない
  const big = 134217729;
  const t = minimal();
  const face = single(nth(t.pages, 0));
  face.image = {
    width: big,
    height: big,
    tiles: [
      { src: "a.webp", x: 0, y: 0, width: big - 1, height: big },
      { src: "b.webp", x: big - 1, y: 0, width: 1, height: big - 1 },
    ],
  };
  assert.match(nth(issuesOf(t), 0), /過不足なく/);
  // 同じ位置のタイルを大量に並べても、重なりの報告は 1 件
  face.image = {
    width: 1,
    height: 1,
    tiles: Array.from({ length: 300 }, () => ({
      src: "a.webp",
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    })),
  };
  assert.equal(issuesOf(t).filter((i) => /重なって/.test(i)).length, 1);

  // 矩形の extras もオブジェクトでなければならない
  const e = full();
  const rect = nth(nth(e.pages, 0).textAreas, 0).rect as { extras?: unknown };
  rect.extras = 42;
  assert.equal(issuesOf(e).length, 1);
});

test("shapeOutline: path data を部分パスごとの閉じた折れ線にする", () => {
  assert.deepEqual(shapeOutline("M0 0 L1 0 L1 1 Z M0.2 0.2 h0.1 v0.1"), [
    [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
    [
      [0.2, 0.2],
      [0.30000000000000004, 0.2],
      [0.30000000000000004, 0.30000000000000004],
    ],
  ]);
  // 曲線は分けて頂点にする。M だけの部分パスは含めない
  const curve = shapeOutline("M0 0 Q0.5 1 1 0 Z M0.5 0.5");
  assert.equal(curve?.length, 1);
  assert.equal(curve?.[0]?.length, 33); // 始点・曲線を 32 等分した途中の 31 点・終点
  assert.equal(shapeOutline("L0 0"), null);
});
