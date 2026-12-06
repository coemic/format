/**
 * `shape`(Coemic Document 1.0 の 6.3)の検査。値は SVG の path data(`d` 属性の値)で、
 * 座標は面の正規化座標。文法(SVG 1.1 の 8.3.9)に従うかを調べ、従っていれば
 * 外接矩形と、塗る範囲(nonzero)が空でないかを返す。文字列を DOM に入れず、ここで読む
 */

/** 外接矩形(正規化座標) */
export interface ShapeBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ShapeCheck =
  | { ok: true; bounds: ShapeBounds }
  | { ok: false; message: string };

type Point = readonly [number, number];

interface Arc {
  kind: "arc";
  from: Point;
  to: Point;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** x 軸の回転の cos と sin */
  cos: number;
  sin: number;
  /** 始点の角度と、掃く角度(ラジアン。負なら逆回り) */
  theta: number;
  delta: number;
}

/** path data が描く線の1区間。円弧は中心の表現(SVG 1.1 の F.6.5)に直して持つ */
type Segment =
  | { kind: "line"; from: Point; to: Point }
  | { kind: "quad"; from: Point; c: Point; to: Point }
  | { kind: "cubic"; from: Point; c1: Point; c2: Point; to: Point }
  | Arc;

/** 部分パス。塗るときは始点へ閉じる(SVG の fill の規則) */
interface Subpath {
  segments: Segment[];
}

class Invalid extends Error {}

const WSP = " \t\r\n";
const DIGIT = /[0-9]/;

/** SVG 1.1 の path data の文法どおりに読む。数値は最長一致で切り出す(`0.5.5` は 0.5 と .5) */
class Scanner {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }

  get done(): boolean {
    return this.at >= this.text.length;
  }
  peek(): string {
    return this.text.charAt(this.at);
  }
  skipWsp(): void {
    while (!this.done && WSP.includes(this.peek())) this.at++;
  }
  /** comma-wsp を読む。読んだらその中にカンマがあったかを返す。何も無ければ null */
  commaWsp(): { comma: boolean } | null {
    const start = this.at;
    this.skipWsp();
    let comma = false;
    if (this.peek() === ",") {
      comma = true;
      this.at++;
      this.skipWsp();
    }
    return this.at > start ? { comma } : null;
  }
  /** 位置 at から数値が始まるか(符号を許すか) */
  startsNumber(signed: boolean): boolean {
    const c = this.peek();
    if (DIGIT.test(c) || c === ".") return true;
    return signed && (c === "+" || c === "-");
  }
  number(signed: boolean): number {
    const start = this.at;
    if (signed && (this.peek() === "+" || this.peek() === "-")) this.at++;
    let digits = this.digits();
    if (this.peek() === ".") {
      this.at++;
      digits += this.digits();
    }
    if (digits === 0) throw new Invalid("shape の数値が読めません");
    // 指数は数字が続くときだけ。続かなければ e は次の字句(文法の違反)として残す
    const mark = this.at;
    if (this.peek() === "e" || this.peek() === "E") {
      this.at++;
      if (this.peek() === "+" || this.peek() === "-") this.at++;
      if (this.digits() === 0) this.at = mark;
    }
    const value = Number(this.text.slice(start, this.at));
    if (!Number.isFinite(value))
      throw new Invalid("shape の数値が大きすぎます");
    return value;
  }
  flag(): boolean {
    const c = this.peek();
    if (c !== "0" && c !== "1")
      throw new Invalid("shape の円弧のフラグは 0 か 1 でなければなりません");
    this.at++;
    return c === "1";
  }
  private digits(): number {
    const start = this.at;
    while (DIGIT.test(this.peek())) this.at++;
    return this.at - start;
  }
}

/** コマンドごとの引数の形。`n` は符号つきの数値、`u` は符号の無い数値、`f` はフラグ */
const ARGUMENTS: Readonly<Record<string, string>> = {
  M: "nn",
  L: "nn",
  H: "n",
  V: "n",
  C: "nnnnnn",
  S: "nnnn",
  Q: "nnnn",
  T: "nn",
  A: "uunffnn",
};

/**
 * 引数の組を1つ読む。組の中の区切りは文法どおり(回転の角度とフラグの間だけは区切りが必須)。
 * 最初の値の前の区切りは呼ぶ側が読む
 */
function readArguments(s: Scanner, shape: string): number[] {
  const values: number[] = [];
  for (const [i, kind] of [...shape].entries()) {
    if (i > 0) {
      const sep = s.commaWsp();
      if (sep == null && shape[i - 1] === "n" && kind === "f")
        throw new Invalid("shape の円弧の角度とフラグの間には区切りが必要です");
    }
    if (kind === "f") values.push(s.flag() ? 1 : 0);
    else {
      if (!s.startsNumber(kind === "n"))
        throw new Invalid("shape のコマンドの引数が足りません");
      values.push(s.number(kind === "n"));
    }
  }
  return values;
}

/** 点 `about` について `p` を反射した点(S と T の最初の制御点)。前の制御点が無ければ about */
const reflect = (p: Point | null, about: Point): Point =>
  p ? [2 * about[0] - p[0], 2 * about[1] - p[1]] : about;

/** 部分パスの列を組み立てる。現在点と、S・T が反射する直前の制御点を持つ */
class PathBuilder {
  readonly subpaths: Subpath[] = [];
  current: Point = [0, 0];
  private start: Point = [0, 0];
  private segments: Segment[] | null = null;
  private lastCubic: Point | null = null;
  private lastQuad: Point | null = null;

  get started(): boolean {
    return this.segments != null;
  }

  /** コマンド1つ分の引数の組を適用する。`M` の2組目以降は呼ぶ側が `L` にして渡す */
  apply(command: string, relative: boolean, v: readonly number[]): void {
    const at = (i: number) => v[i] ?? 0;
    const pt = (i: number): Point =>
      relative
        ? [this.current[0] + at(i), this.current[1] + at(i + 1)]
        : [at(i), at(i + 1)];
    const [x, y] = this.current;
    let cubic: Point | null = null;
    let quad: Point | null = null;
    switch (command) {
      case "M":
        this.current = pt(0);
        this.start = this.current;
        this.segments = [];
        this.subpaths.push({ segments: this.segments });
        break;
      case "L":
        this.line(pt(0));
        break;
      case "H":
        this.line([relative ? x + at(0) : at(0), y]);
        break;
      case "V":
        this.line([x, relative ? y + at(0) : at(0)]);
        break;
      case "C":
        cubic = this.cubic(pt(0), pt(2), pt(4));
        break;
      case "S":
        cubic = this.cubic(reflect(this.lastCubic, this.current), pt(0), pt(2));
        break;
      case "Q":
        quad = this.quad(pt(0), pt(2));
        break;
      case "T":
        quad = this.quad(reflect(this.lastQuad, this.current), pt(0));
        break;
      default: {
        // A
        const to = pt(5);
        const arc = arcSegment(this.current, to, {
          rx: at(0),
          ry: at(1),
          angle: at(2),
          largeArc: at(3) === 1,
          sweep: at(4) === 1,
        });
        if (arc) this.segments?.push(arc);
        this.current = to;
      }
    }
    this.lastCubic = cubic;
    this.lastQuad = quad;
  }

  close(): void {
    this.line(this.start);
    this.lastCubic = null;
    this.lastQuad = null;
  }

  private line(to: Point): void {
    this.segments?.push({ kind: "line", from: this.current, to });
    this.current = to;
  }
  private cubic(c1: Point, c2: Point, to: Point): Point {
    this.segments?.push({ kind: "cubic", from: this.current, c1, c2, to });
    this.current = to;
    return c2;
  }
  private quad(c: Point, to: Point): Point {
    this.segments?.push({ kind: "quad", from: this.current, c, to });
    this.current = to;
    return c;
  }
}

/**
 * コマンドの引数の組を、続くかぎり読む。組の間のカンマのあとには組が続かなければならない。
 * `M` の2組目以降は `L`(m なら l)として扱う
 */
function readCommand(
  s: Scanner,
  path: PathBuilder,
  upper: string,
  relative: boolean,
): void {
  const shape = ARGUMENTS[upper] ?? "";
  let command = upper;
  for (;;) {
    path.apply(command, relative, readArguments(s, shape));
    if (command === "M") command = "L";
    const mark = s.at;
    const sep = s.commaWsp();
    if (s.startsNumber(shape[0] === "n")) continue;
    if (sep?.comma) throw new Invalid("shape のカンマのあとに数値がありません");
    s.at = mark;
    return;
  }
}

/** 文字列を読み、部分パスの列にする */
function parsePath(d: string): Subpath[] {
  const s = new Scanner(d);
  const path = new PathBuilder();
  s.skipWsp();
  while (!s.done) {
    const letter = s.peek();
    const upper = letter.toUpperCase();
    if (!(upper in ARGUMENTS || upper === "Z"))
      throw new Invalid(`shape に読めない文字があります: ${letter}`);
    if (!path.started && upper !== "M")
      throw new Invalid("shape は M か m で始まらなければなりません");
    s.at++;
    s.skipWsp();
    if (upper === "Z") path.close();
    else readCommand(s, path, upper, letter !== upper);
    s.skipWsp();
  }
  return path.subpaths;
}

interface ArcParameters {
  rx: number;
  ry: number;
  /** x 軸の回転(度) */
  angle: number;
  largeArc: boolean;
  sweep: boolean;
}

/**
 * 円弧を中心の表現に直す(SVG 1.1 の F.6.5)。範囲外の値の扱いは F.6.2 による:
 * 端点が同じなら描かない、半径が 0 なら直線、半径の符号は捨てる、半径が足りなければ拡大する(F.6.6)
 */
function arcSegment(from: Point, to: Point, a: ArcParameters): Segment | null {
  if (from[0] === to[0] && from[1] === to[1]) return null;
  let rx = Math.abs(a.rx);
  let ry = Math.abs(a.ry);
  if (rx === 0 || ry === 0) return { kind: "line", from, to };
  const phi = (a.angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (a.largeArc === a.sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from[0] + to[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + to[1]) / 2;
  const theta = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let delta = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - theta;
  if (a.sweep && delta < 0) delta += 2 * Math.PI;
  if (!a.sweep && delta > 0) delta -= 2 * Math.PI;
  return { kind: "arc", from, to, cx, cy, rx, ry, cos, sin, theta, delta };
}

const bezier2 = (a: number, b: number, c: number, t: number) =>
  (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
const bezier3 = (a: number, b: number, c: number, d: number, t: number) =>
  (1 - t) ** 3 * a +
  3 * (1 - t) ** 2 * t * b +
  3 * (1 - t) * t * t * c +
  t ** 3 * d;

/** 区間の上の位置 t(0〜1。円弧は掃く角度の割合)の点 */
function pointAt(seg: Segment, t: number): Point {
  switch (seg.kind) {
    case "line":
      return [
        seg.from[0] + (seg.to[0] - seg.from[0]) * t,
        seg.from[1] + (seg.to[1] - seg.from[1]) * t,
      ];
    case "quad":
      return [
        bezier2(seg.from[0], seg.c[0], seg.to[0], t),
        bezier2(seg.from[1], seg.c[1], seg.to[1], t),
      ];
    case "cubic":
      return [
        bezier3(seg.from[0], seg.c1[0], seg.c2[0], seg.to[0], t),
        bezier3(seg.from[1], seg.c1[1], seg.c2[1], seg.to[1], t),
      ];
    default: {
      const angle = seg.theta + seg.delta * t;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      return [
        seg.cx + seg.rx * seg.cos * c - seg.ry * seg.sin * s,
        seg.cy + seg.rx * seg.sin * c + seg.ry * seg.cos * s,
      ];
    }
  }
}

/** 0 < t < 1 の根(a t² + b t + c = 0) */
function unitRoots(a: number, b: number, c: number): number[] {
  let roots: number[] = [];
  if (Math.abs(a) >= 1e-15) {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      roots = [(-b + r) / (2 * a), (-b - r) / (2 * a)];
    }
  } else if (Math.abs(b) >= 1e-15) roots = [-c / b];
  return roots.filter((t) => t > 0 && t < 1);
}

/** 円弧の上で x か y が極値をとる位置(掃く角度の割合。0 < t < 1) */
function arcExtrema(seg: Arc): number[] {
  // x と y がそれぞれ極値をとる角度は、半周ごとに1つずつある
  const bases = [
    Math.atan2(-seg.ry * seg.sin, seg.rx * seg.cos),
    Math.atan2(seg.ry * seg.cos, seg.rx * seg.sin),
  ];
  const out: number[] = [];
  for (const base of bases) {
    for (let k = -4; k <= 4; k++) {
      const t = (base + k * Math.PI - seg.theta) / seg.delta;
      if (t > 0 && t < 1) out.push(t);
    }
  }
  return out;
}

/** 区間の上で x か y が極値をとる位置(0 < t < 1)。端点は含まない */
function extrema(seg: Segment): number[] {
  switch (seg.kind) {
    case "line":
      return [];
    case "quad":
      return [0, 1].flatMap((axis) => {
        const p0 = seg.from[axis] ?? 0;
        const p1 = seg.c[axis] ?? 0;
        return unitRoots(
          0,
          2 * (p0 - 2 * p1 + (seg.to[axis] ?? 0)),
          2 * (p1 - p0),
        );
      });
    case "cubic":
      return [0, 1].flatMap((axis) => {
        const p0 = seg.from[axis] ?? 0;
        const p1 = seg.c1[axis] ?? 0;
        const p2 = seg.c2[axis] ?? 0;
        const p3 = seg.to[axis] ?? 0;
        return unitRoots(
          3 * (-p0 + 3 * p1 - 3 * p2 + p3),
          6 * (p0 - 2 * p1 + p2),
          3 * (p1 - p0),
        );
      });
    default:
      return arcExtrema(seg);
  }
}

/** 塗る範囲の判定に使う折れ線の分割数。曲線は等分、円弧は掃く角度で分ける */
function flattenSteps(seg: Segment): number {
  if (seg.kind === "line") return 1;
  if (seg.kind === "arc")
    return Math.max(1, Math.ceil(Math.abs(seg.delta) / (Math.PI / 32)));
  return 32;
}

type Edge = readonly [Point, Point];

/**
 * 部分パスを折れ線に直した頂点の列。曲線と円弧は flattenSteps で分ける。
 * 連続する同じ点は1つにし、始点へ閉じる辺の終点(始点と同じ点)は含めない。M だけの部分パスは含めない
 */
function outlineOf(subpaths: Subpath[]): Point[][] {
  const out: Point[][] = [];
  for (const { segments } of subpaths) {
    const first = segments[0];
    if (!first) continue;
    const ring: Point[] = [first.from];
    const push = (p: Point) => {
      const prev = ring.at(-1);
      if (prev && (p[0] !== prev[0] || p[1] !== prev[1])) ring.push(p);
    };
    for (const seg of segments) {
      const n = flattenSteps(seg);
      for (let i = 1; i < n; i++) push(pointAt(seg, i / n));
      push(seg.to);
    }
    const last = ring.at(-1);
    if (
      ring.length > 1 &&
      last?.[0] === first.from[0] &&
      last[1] === first.from[1]
    )
      ring.pop();
    out.push(ring);
  }
  return out;
}

/** 部分パスを閉じた多角形の辺の列にする(塗るときは開いた部分パスも始点へ閉じる) */
function polygonEdges(rings: Point[][]): Edge[] {
  const edges: Edge[] = [];
  for (const ring of rings) {
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length];
      if (b && (a[0] !== b[0] || a[1] !== b[1])) edges.push([a, b]);
    }
  }
  return edges;
}

const cross = (o: Point, a: Point, b: Point) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** 点の周りの巻き数(nonzero の規則で 0 でなければ塗る範囲の内側) */
function winding(p: Point, edges: Edge[]): number {
  let w = 0;
  for (const [a, b] of edges) {
    if (a[1] <= p[1]) {
      if (b[1] > p[1] && cross(a, b, p) > 0) w++;
    } else if (b[1] <= p[1] && cross(a, b, p) < 0) w--;
  }
  return w;
}

/** 辺の上の位置 t(0〜1)の点の両側に少しずらした2点のどちらかが塗る範囲に入るか */
function sideFilled(edge: Edge, t: number, edges: Edge[]): boolean {
  const [a, b] = edge;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return false;
  const mx = a[0] + dx * t;
  const my = a[1] + dy * t;
  const eps = 1e-9;
  const nx = (-dy / len) * eps;
  const ny = (dx / len) * eps;
  return (
    winding([mx + nx, my + ny], edges) !== 0 ||
    winding([mx - nx, my - ny], edges) !== 0
  );
}

/** 辺 e が辺 f と交わる・重なる位置(e の上の t)。区切りの候補にする */
function splitParameters(e: Edge, f: Edge): number[] {
  const [p, p2] = e;
  const [q, q2] = f;
  const r: Point = [p2[0] - p[0], p2[1] - p[1]];
  const s: Point = [q2[0] - q[0], q2[1] - q[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  const qp: Point = [q[0] - p[0], q[1] - p[1]];
  const rr = r[0] * r[0] + r[1] * r[1];
  if (rr === 0) return [];
  if (denom === 0) {
    // 平行。同じ直線の上なら f の端点を e へ射影した位置で区切る
    if (qp[0] * r[1] - qp[1] * r[0] !== 0) return [];
    return [q, q2].map(
      (x) => ((x[0] - p[0]) * r[0] + (x[1] - p[1]) * r[1]) / rr,
    );
  }
  const t = (qp[0] * s[1] - qp[1] * s[0]) / denom;
  const u = (qp[0] * r[1] - qp[1] * r[0]) / denom;
  return u >= 0 && u <= 1 ? [t] : [];
}

/** 辺を他の辺との交点で区切り、区切った各部分の中点の両側を調べる */
function splitEdgeFilled(index: number, edges: Edge[]): boolean {
  const edge = edges[index];
  if (!edge) return false;
  const ts = new Set<number>([0, 1]);
  for (const [j, f] of edges.entries()) {
    if (j === index) continue;
    for (const t of splitParameters(edge, f)) if (t > 0 && t < 1) ts.add(t);
  }
  const sorted = [...ts].sort((a, b) => a - b);
  for (let k = 0; k + 1 < sorted.length; k++) {
    const t = ((sorted[k] ?? 0) + (sorted[k + 1] ?? 0)) / 2;
    if (sideFilled(edge, t, edges)) return true;
  }
  return false;
}

/**
 * 塗る範囲(nonzero)が空でないか。塗る範囲があれば、その境界はどこかの辺の上にあり、
 * 境界の辺の片側は巻き数が 0 でない。辺を他の辺との交点で区切ると、区切った各部分の両側の巻き数は
 * 一定になるので、各部分の中点の両側を調べれば足りる
 */
function hasFill(edges: Edge[]): boolean {
  // ふつうの図形は辺の中点で決まる。決まらないときだけ区切って調べる
  if (edges.some((e) => sideFilled(e, 0.5, edges))) return true;
  return edges.some((_, i) => splitEdgeFilled(i, edges));
}

/**
 * `shape` を検査し、外接矩形を返す。文法に従い、塗る範囲が空でない path data だけを受け付ける。
 * 外接矩形は線そのもの(制御点ではない)を囲む最小の矩形で、M だけの部分パスは含まない
 */
export function checkShape(shape: string): ShapeCheck {
  try {
    const subpaths = parsePath(shape);
    const points = subpaths.flatMap(({ segments }) =>
      segments.flatMap((seg) => [
        seg.from,
        seg.to,
        ...extrema(seg).map((t) => pointAt(seg, t)),
      ]),
    );
    if (points.length === 0 || !hasFill(polygonEdges(outlineOf(subpaths))))
      throw new Invalid("shape の塗る範囲が空です");
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const [x, y] of points) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return { ok: true, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, message: e.message };
    throw e;
  }
}

/**
 * `shape` を折れ線に直した輪郭。部分パスごとの、閉じた多角形の頂点(正規化座標)の列で、
 * 塗る範囲は nonzero の規則で決まる。始点へ閉じる辺は含めない(最後の頂点から最初の頂点へ閉じる)。
 * M だけの部分パスは含めない。曲線と円弧の分け方は検証(checkShape)の塗る範囲の判定と同じ。
 * 文法に従わなければ null
 */
export function shapeOutline(shape: string): [number, number][][] | null {
  try {
    return outlineOf(parsePath(shape)).map((ring) =>
      ring.map(([x, y]): [number, number] => [x, y]),
    );
  } catch (e) {
    if (e instanceof Invalid) return null;
    throw e;
  }
}
