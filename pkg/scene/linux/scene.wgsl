// The bookcase: hardcover books as solid shapes, walked up to ray by ray, on wood, under lamps.
// The front of the shelf is the plane z = 0; the reader's eye is before it, at a negative z.

struct Book {
    at: vec4f,      // the foot of the spine's middle; which layer its pictures are in
    u: vec4f,       // across the spine; its thickness
    v: vec4f,       // up; its height
    w: vec4f,       // from the spine to the fore edge; its width
    cloth: vec4f,   // color beside the cover; thickness its spine was lettered for
    ink: vec4f,     // color of the lettering; height likewise
}
struct Scene {
    eye: vec4f,     // the eye; 0 a compartment, 1 a shelf, 2 a book in the air
    box: vec4f,     // inner width, height and depth; 1 without wood and lamps
    board: vec4f,   // color; how many lamps
    wall: vec4f,    // color; how many books
    lamp: vec4f,    // color of what the lamps throw; seed of the grain
    glow: vec4f,    // color of the lamps themselves; samples a side
    tile: vec4f,    // corner of this part in dots; what it shows there: left and top
    how: vec4f,     // dots to a unit; where the grain starts, across and up; 1 for books alone
    lamps: array<vec4f, 8>,
    books: array<Book, 12>,
}

@group(0) @binding(0) var<uniform> S: Scene;
@group(1) @binding(0) var covers: texture_2d_array<f32>;
@group(1) @binding(1) var stamps: texture_2d_array<f32>;
@group(1) @binding(2) var grounds: texture_2d<f32>;
@group(1) @binding(3) var large: texture_2d<f32>;
@group(1) @binding(4) var smp: sampler;

const KEY = vec3f(-0.4212, 0.3811, -0.8223);
const SKY = vec3f(0.0, 0.5070, -0.8619);
const CONE = vec3f(0.0, -0.8499, 0.5269);
const STAMP = 7.0;

fn boxed(p: vec3f, b: vec3f, r: f32) -> f32 { let q = abs(p) - b + r; return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
fn bulge(t: f32) -> f32 { return clamp(t * 0.17, 1.6, 4.6); }
// Whole numbers in, so that neighbors agree on the corner they share.
fn speck(p: vec2i) -> f32 {
    var h = bitcast<u32>(p.x) * 374761393u + bitcast<u32>(p.y) * 668265263u + 2246822519u;
    h = (h ^ (h >> 13u)) * 1274126177u; h = (h ^ (h >> 16u)) * 2654435761u;
    return f32((h ^ (h >> 15u)) & 0xffffffu) / 16777216.0;
}
fn hash(p: vec2f) -> f32 { return speck(bitcast<vec2i>(p)); }
fn noise(p: vec2f) -> f32 {
    let i = vec2i(floor(p)); var f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(speck(i), speck(i + vec2i(1, 0)), f.x), mix(speck(i + vec2i(0, 1)), speck(i + vec2i(1, 1)), f.x), f.y);
}
fn light_of(c: vec3f) -> vec3f { return pow(c, vec3f(2.2)); }

fn inside(i: i32, p: vec3f) -> vec3f { let q = p - S.books[i].at.xyz; return vec3f(dot(q, S.books[i].u.xyz), dot(q, S.books[i].v.xyz), dot(q, S.books[i].w.xyz)); }

// Distance to a book, and its part there: 1 the spine, 2 a board, 3 a hinge, 4 the pages.
fn near(i: i32, l: vec3f) -> vec2f {
    let t = S.books[i].u.w; let h = S.books[i].v.w; let w = S.books[i].w.w;
    let far = boxed(l - vec3f(0.0, h * 0.5, w * 0.5), vec3f(t * 0.5, h * 0.5, w * 0.5) + 0.3, 0.0);
    if (far > 6.0) { return vec2f(far, 0.0); }
    let b = bulge(t); let js = b + 3.2; let bt = 1.75;
    let a = vec3f(abs(l.x), l.y - h * 0.5, l.z);
    let hw = t * 0.5 - 0.35; let r = (hw * hw + b * b) / (2.0 * b);
    let d1 = max(max(length(vec2f(l.x, l.z - r)) - r, a.x - hw), max(l.z - b - 1.0, abs(a.y) - h * 0.5));
    let d2 = boxed(a - vec3f(t * 0.5 - bt * 0.5, 0.0, (js + w) * 0.5), vec3f(bt * 0.5, h * 0.5, (w - js) * 0.5), 0.45);
    let d3 = boxed(a - vec3f(0.0, 0.0, (b + js) * 0.5 + 0.4), vec3f(t * 0.5 - 1.25, h * 0.5 - 0.15, (js - b) * 0.5 + 1.0), 0.2);
    let d4 = boxed(a - vec3f(0.0, 0.0, (b + w - 3.0) * 0.5), vec3f(t * 0.5 - bt + 0.05, h * 0.5 - 2.6, (w - 3.0 - b) * 0.5), 0.1);
    var o = vec2f(d1, 1.0);
    if (d2 < o.x) { o = vec2f(d2, 2.0); }
    if (d3 < o.x) { o = vec2f(d3, 3.0); }
    if (d4 < o.x) { o = vec2f(d4, 4.0); }
    return o;
}
fn books(p: vec3f) -> f32 { var d = 1e3; let n = i32(S.wall.w); for (var i = 0; i < n; i++) { d = min(d, near(i, inside(i, p)).x); } return d; }
fn room(p: vec3f) -> f32 {
    if (S.eye.w == 2.0) { return 1e3; }
    if (p.z < 0.0) { return min(max(p.y, -p.z), 1e3); }
    var d = min(min(p.y, S.box.z - p.z), S.box.y - p.y);
    if (S.eye.w == 0.0) { d = min(d, min(p.x, S.box.x - p.x)); }
    return d;
}

struct Hit { t: f32, book: i32, part: f32 }

// The first book on the way, before `far`. Each is only looked at where the way crosses its box.
fn march(o: vec3f, d: vec3f, far: f32) -> Hit {
    var hit = Hit(far, -1, 0.0);
    // One by itself is only shaded by those beside it.
    let n = select(i32(S.wall.w), 1, S.how.w == 1.0);
    for (var i = 0; i < n; i++) {
        let lo = inside(i, o);
        let ld = vec3f(dot(d, S.books[i].u.xyz), dot(d, S.books[i].v.xyz), dot(d, S.books[i].w.xyz));
        let t = S.books[i].u.w; let h = S.books[i].v.w; let w = S.books[i].w.w;
        let k = 1.0 / select(ld, vec3f(1e-6), abs(ld) < vec3f(1e-6));
        let a = (vec3f(-t * 0.5 - 0.1, -0.1, -0.1) - lo) * k; let b = (vec3f(t * 0.5 + 0.1, h + 0.1, w + 0.1) - lo) * k;
        let from3 = min(a, b); let to3 = max(a, b);
        var s = max(max(from3.x, from3.y), max(from3.z, 0.0));
        let end = min(min(to3.x, to3.y), min(to3.z, hit.t));
        for (var j = 0; j < 72 && s < end; j++) {
            let r = near(i, lo + ld * s);
            if (r.x < 0.012) { hit = Hit(s, i, r.y); break; }
            s += r.x * 0.94;
        }
    }
    return hit;
}

struct Flat { t: f32, n: vec3f, side: i32 }
fn walls(o: vec3f, d: vec3f) -> Flat {
    var f = Flat(1e5, vec3f(0.0, 1.0, 0.0), 0);
    if (d.y < 0.0) { let a = -o.y / d.y; if (a > 0.0 && (o + d * a).z > 0.0) { f = Flat(a, vec3f(0.0, 1.0, 0.0), 1); } }
    if (d.z > 0.0) { let a = (S.box.z - o.z) / d.z; if (a > 0.0 && a < f.t) { f = Flat(a, vec3f(0.0, 0.0, -1.0), 2); } }
    if (S.eye.w == 0.0 && abs(d.x) > 1e-6) { let a = (select(0.0, S.box.x, d.x > 0.0) - o.x) / d.x; if (a > 0.0 && a < f.t && (o + d * a).z > 0.0) { f = Flat(a, vec3f(-sign(d.x), 0.0, 0.0), 3); } }
    if (d.y > 0.0) { let a = (S.box.y - o.y) / d.y; if (a < f.t && (o + d * a).z > 0.0) { f = Flat(a, vec3f(0.0, -1.0, 0.0), 4); } }
    return f;
}

// How much of a lamp is seen from a point, soft at the rim. A book only counts where the way passes
// close enough to it to dim the light.
fn shade(p: vec3f, n: vec3f, l: vec3f, k: f32) -> f32 {
    var s = 1.0; let m = length(l - p); let d = (l - p) / m; let o = p + n * 0.12;
    let count = i32(S.wall.w);
    for (var i = 0; i < count; i++) {
        let lo = inside(i, o);
        let ld = vec3f(dot(d, S.books[i].u.xyz), dot(d, S.books[i].v.xyz), dot(d, S.books[i].w.xyz));
        let t = S.books[i].u.w; let h = S.books[i].v.w; let w = S.books[i].w.w;
        let c = lo - vec3f(0.0, h * 0.5, w * 0.5); let b = vec3f(t, h, w) * 0.5;
        // The rim is as wide as a k-th of the way gone, so the box grows with the farthest point of it.
        let far = min(max(dot(-c, ld), 0.0) + length(b), m); let r = b + far / k + 0.1;
        let q = 1.0 / select(ld, vec3f(1e-6), abs(ld) < vec3f(1e-6));
        let a0 = (-r - c) * q; let a1 = (r - c) * q; let from3 = min(a0, a1); let to3 = max(a0, a1);
        var g = max(max(from3.x, from3.y), max(from3.z, 0.35));
        let end = min(min(to3.x, to3.y), min(to3.z, m));
        for (var j = 0; j < 34 && g < end; j++) {
            let v = near(i, lo + ld * g).x; s = min(s, k * v / g);
            if (s < 0.004) { return 0.0; }
            g += clamp(v, 0.35, 9.0);
        }
    }
    return smoothstep(0.0, 1.0, clamp(s, 0.0, 1.0));
}
fn corners(p: vec3f, n: vec3f) -> f32 {
    var o = 0.0; var k = 1.0; var h = 0.35;
    for (var i = 1; i < 7; i++) { h *= 1.9; let d = min(books(p + n * h), room(p + n * h)); o += (h - min(d, h)) / h * k; k *= 0.72; }
    return clamp(1.0 - 0.36 * o, 0.0, 1.0);
}

fn stamp(i: i32, q: vec2f) -> f32 { return textureSampleLevel(stamps, smp, q * STAMP / vec2f(272.0, 968.0), i32(S.books[i].at.w) % 1000, max(log2(STAMP / (S.how.x * S.glow.w)), 0.0)).r; }
fn cover(i: i32, q: vec2f) -> vec3f {
    let layer = i32(S.books[i].at.w); let dots = S.books[i].w.w * S.how.x * S.glow.w;
    if (S.books[i].at.w >= 1000.0) { return light_of(textureSampleLevel(large, smp, q, max(log2(f32(textureDimensions(large).x) / dots), 0.0)).rgb); }
    return light_of(textureSampleLevel(covers, smp, q, layer, max(log2(320.0 / dots), 0.0)).rgb);
}

struct Paint { c: vec3f, bend: vec3f, foil: f32, cloth: f32 }

// Cloth with foil pressed into it: the lettering has a lip that shades or catches the light, and the
// threads show in it.
fn spine(i: i32, l: vec3f) -> Paint {
    let bk = S.books[i];
    let q = vec2f(clamp((l.x + bk.u.w * 0.5) / bk.u.w, 0.01, 0.99) * bk.cloth.w, (1.0 - clamp(l.y / bk.v.w, 0.004, 0.996)) * bk.ink.w);
    let column = i32(bk.at.w) % 1000;
    let b = light_of(textureSampleLevel(grounds, smp, vec2f((f32(column) + 0.5) / f32(textureDimensions(grounds).x), q.y / bk.ink.w), 0.0).rgb);
    let e = 0.17; let m = stamp(i, q);
    let g = vec2f(stamp(i, q + vec2f(e, 0.0)) - stamp(i, q - vec2f(e, 0.0)), stamp(i, q - vec2f(0.0, e)) - stamp(i, q + vec2f(0.0, e)));
    let up = vec2f(bk.u.y, -bk.v.y); let lip = m * (1.0 - stamp(i, q + up * 0.46)); let low = (1.0 - m) * stamp(i, q + up * 0.36);
    let wx = sin(l.x * 8.2 + noise(l.xy * 2.0) * 1.6); let wy = sin(l.y * 8.2 + noise(l.yx * 2.0 + 7.0) * 1.6);
    let weave = wx * wy * 0.6 + (noise(l.xy * 9.0) - 0.5) * 0.8;
    var bend = (bk.u.xyz * g.x + bk.v.xyz * g.y) * 0.75;
    bend += (bk.u.xyz * cos(l.x * 8.2) * wy + bk.v.xyz * cos(l.y * 8.2) * wx) * 0.05 * (1.0 - 0.6 * m);
    let foil = m * (1.0 - 0.10 * smoothstep(0.6, 0.95, noise(l.xy * 4.1)));
    let a = mix(b * (1.0 + 0.13 * weave) + 0.0025 * weave, bk.ink.rgb * (1.0 + 0.05 * weave), foil) * (1.0 - 0.62 * lip);
    return Paint(a + (b * 0.55 + 0.018) * low, bend, foil, 1.0);
}
fn paint(i: i32, part: f32, l: vec3f, n: vec3f) -> Paint {
    let bk = S.books[i]; let nl = vec3f(dot(n, bk.u.xyz), dot(n, bk.v.xyz), dot(n, bk.w.xyz));
    let t = bk.u.w; let h = bk.v.w; let w = bk.w.w; let b = bulge(t);
    if (part == 4.0) {
        let s = 0.5 + 0.5 * sin(l.x * 9.0 + noise(vec2f(l.x * 3.0, l.z * 0.2 + l.y * 0.05)) * 5.0);
        return Paint(mix(vec3f(0.50, 0.43, 0.31), vec3f(0.74, 0.67, 0.52), s * 0.7 + 0.2 * noise(vec2f(l.x * 7.0, 1.0))), vec3f(0.0), 0.0, 0.0);
    }
    if (part == 1.0 || part == 3.0) { return spine(i, l); }
    let q = vec2f((l.z - b) / (w - b), 1.0 - l.y / h);
    if (nl.x > 0.6) { return Paint(cover(i, clamp(q, vec2f(0.003), vec2f(0.997))), vec3f(0.0), 0.0, 1.0); }
    // Turned-in edges and the back board carry the color of the cover's edge.
    if (l.x > 0.0) { return Paint(mix(cover(i, clamp(q, vec2f(0.012), vec2f(0.988))), bk.cloth.rgb, 0.35), vec3f(0.0), 0.0, 1.0); }
    return Paint(bk.cloth.rgb, vec3f(0.0), 0.0, 1.0);
}

// What light reaches a surface is worked out once in a dot for each surface seen in it: the ways to
// the lamps are what takes time, and they hardly differ from one sample to the next.
struct Lit { id: i32, n: vec3f, o: f32, all: vec3f, shine: vec3f, lamps: array<f32, 8> }
const KEPT = 3;
var<private> lit: array<Lit, KEPT>;
var<private> lit_n: i32 = 0;

fn lamp_at(i: i32, j: i32) -> vec3f { return S.lamps[i].xyz + vec3f((f32(j) - 0.5) * select(20.0, 33.0, S.eye.w == 1.0), 0.0, 0.0); }
fn from_lamp(q: vec3f, p: vec3f, n: vec3f) -> f32 {
    var d = q - p; let m = length(d); d /= m;
    return smoothstep(0.34, 0.96, dot(-d, CONE)) * max(dot(n, d), 0.0) / (1.0 + m * m / 12000.0);
}
// `flat_n` is the surface's own direction, before what is pressed or woven into it.
fn reach(id: i32, p: vec3f, flat_n: vec3f) -> i32 {
    for (var i = 0; i < lit_n; i++) { if (lit[i].id == id && dot(lit[i].n, flat_n) > 0.94) { return i; } }
    let at = min(lit_n, KEPT - 1); lit_n = at + 1;
    lit[at].id = id; lit[at].n = flat_n; lit[at].o = corners(p, flat_n);
    for (var i = 0; i < i32(S.board.w); i++) {
        var all = 0.0; var seen = 0.0;
        for (var j = 0; j < 2; j++) {
            let q = lamp_at(i, j);
            if (abs(q.x - p.x) >= 230.0) { continue; }
            let k = from_lamp(q, p, flat_n);
            if (k > 0.004) { all += k; seen += k * shade(p, flat_n, q, 7.0); }
        }
        lit[at].lamps[i] = select(1.0, seen / max(all, 1e-9), all > 0.0);
    }
    lit[at].all = light_with(at, p, flat_n, true);
    // Cloth and paper barely shine.
    let d = normalize(p - S.eye.xyz);
    var c = vec3f(0.95, 0.97, 1.0) * pow(max(dot(normalize(KEY - d), flat_n), 0.0), 22.0) * 0.007;
    for (var i = 0; i < i32(S.board.w); i++) {
        let f = S.lamps[i].xyz - p;
        c += S.lamp.rgb * S.lamps[i].w / (1.0 + dot(f, f) / 9000.0) * pow(max(dot(normalize(normalize(f) - d), flat_n), 0.0), 18.0) * 0.008;
    }
    lit[at].shine = c;
    return at;
}
// The light on something white there.
fn light_with(at: i32, p: vec3f, n: vec3f, shadows: bool) -> vec3f {
    let o = lit[at].o; let a = 1.0;
    var c = a * vec3f(0.25, 0.258, 0.285) * (0.55 + 0.45 * dot(n, SKY)) * o;
    // The room: a wide soft window behind the reader's left shoulder.
    c += a * vec3f(0.47, 0.468, 0.47) * pow(max(dot(n, KEY), 0.0), 1.2) * mix(1.0, o, 0.8) * (1.0 - smoothstep(0.0, S.box.z * 1.9, p.z));
    for (var i = 0; i < i32(S.board.w); i++) {
        var s = 0.0;
        for (var j = 0; j < 2; j++) { let q = lamp_at(i, j); if (abs(q.x - p.x) < 230.0) { s += 2.0 * from_lamp(q, p, n); } }
        c += a * S.lamp.rgb * s * S.lamps[i].w * select(1.0, lit[at].lamps[i], shadows);
    }
    // Light thrown back up by the board.
    if (S.eye.w != 2.0) { c += a * S.board.rgb * 0.275 * max(0.35 - n.y, 0.0) * exp(-max(p.y, 0.0) / 16.0) * o; }
    return c;
}

// A plank cut from a log; x runs along the grain. How dark it is there, and how high. `foot` is how
// far the next dot is.
fn plank(p: vec2f, seed: f32, high: f32, foot: f32) -> vec2f {
    let x = p.x + seed * 173.0; let y = p.y;
    let wy = y + (noise(vec2f(x * 0.0045, y * 0.022 + seed)) - 0.5) * 13.0 + (noise(vec2f(x * 0.021, y * 0.09 + seed)) - 0.5) * 2.2;
    let dp = 5.0 + 62.0 * noise(vec2f(x * 0.0024, seed + 0.5)); let v = (wy - high * (0.25 + 0.5 * hash(vec2f(seed, 3.0)))) * 1.25;
    let q = sqrt(v * v + dp * dp); let rings = q / 4.6 + 2.6 * noise(vec2f(q * 0.045, seed));
    let year = floor(rings); let f = rings - year; let blur = clamp(foot * 0.3, 0.02, 0.5);
    var late = select(1.0 - (f - 0.86) / 0.14, f / 0.86, f < 0.86); late = mix(late, 0.45, smoothstep(0.25, 0.5, blur));
    let line = late * late * late * (0.35 + 0.65 * hash(vec2f(year, seed)));
    let pores = noise(vec2f(x * 0.075, y * 2.3)) * 0.6 + noise(vec2f(x * 0.19, y * 3.9)) * 0.4; let hole = max(pores - 0.63 - 0.05 * f, 0.0) * 1.5;
    let fibre = noise(vec2f(x * 0.02, y * 1.5)) - 0.5; let fine = noise(vec2f(x * 0.05, y * 6.5)) - 0.5;
    let tone = noise(vec2f(x * 0.0021, wy * 0.013)) - 0.5; let silk = noise(vec2f(x * 0.019 + y * 0.006, y * 0.02)) - 0.5;
    return vec2f(clamp(0.46 * line + 1.25 * hole + 0.07 * fibre + 0.05 * fine + 0.26 * tone + 0.12 * silk + 0.05, 0.0, 0.9), -0.5 * hole - 0.12 * line + 0.05 * fine);
}
fn stain(c: vec3f, s: f32) -> vec3f { return c * mix(vec3f(1.0), vec3f(0.16, 0.11, 0.09), s); }

// The boards' edges that face the reader. Lettering stands on them, so they come out as light as the
// theme's own color for a shelf.
const FULL = 1.75;
fn front(s: vec2f) -> vec3f {
    let foot = 1.0 / S.how.x; let seed = S.lamp.w; let g = s + S.how.yz;
    if (S.eye.w == 1.0) {
        let a = stain(S.board.rgb * FULL, plank(vec2f(g.x, -s.y), seed + 9.0, 46.0, foot).x); let low = 46.0 + s.y;
        let n = normalize(vec3f(0.0, mix(1.1, 0.0, smoothstep(0.0, 1.5, -s.y)) - mix(1.1, 0.0, smoothstep(0.0, 1.2, low)), -1.0));
        let c = a * (vec3f(0.40, 0.41, 0.45) * (0.6 + 0.4 * n.y) + vec3f(0.36) * max(dot(n, KEY), 0.0)) + vec3f(0.5, 0.48, 0.55) * pow(max(n.y, 0.0), 2.0) * 0.16;
        return c * mix(0.72, 1.0, smoothstep(0.0, 5.0, low));
    }
    if (s.x < 0.0 || s.x > S.box.x) {
        let e = min(abs(s.x), abs(s.x - S.box.x)); let k = 1.0 - smoothstep(0.0, 1.0, e);
        let a = stain(S.board.rgb * FULL, plank(vec2f(g.y, g.x * 0.8), seed + floor((g.x + 20.0) / 139.25) * 3.0 + 20.0, 30.0, foot).x);
        let n = normalize(vec3f(select(-k, k, s.x < 0.0), 0.0, -1.0));
        return a * (vec3f(0.34, 0.35, 0.39) * 0.6 + vec3f(0.46) * max(dot(n, KEY), 0.0));
    }
    let e = min(abs(s.y), abs(s.y - S.box.y)); let k = 1.0 - smoothstep(0.0, 1.0, e);
    let a = stain(S.board.rgb * FULL, plank(vec2f(g.x, g.y * 0.8), floor((g.y + 20.0) / 157.0) * 3.0 + 40.0, 30.0, foot).x);
    let n = normalize(vec3f(0.0, select(-k * 1.2, k * 1.2, s.y < 0.0), -1.0));
    let c = a * (vec3f(0.34, 0.35, 0.39) * (0.6 + 0.4 * n.y) + vec3f(0.46) * max(dot(n, KEY), 0.0));
    return c + select(vec3f(0.0), vec3f(0.5, 0.45, 0.58) * k * 0.07, s.y < 0.0);
}
fn hang_lamps(s: vec2f, under: vec3f) -> vec3f {
    var c = under; let w = select(9.0, 14.0, S.eye.w == 1.0);
    for (var i = 0; i < i32(S.board.w); i++) {
        let q = vec2f(s.x - S.lamps[i].x, S.box.y - s.y);
        let d = length(vec2f(max(abs(q.x) - w + 2.0, 0.0), max(q.y - 1.2, 0.0))) - 2.0;
        if (q.y >= 0.0 && d < 0.0) { c = mix(vec3f(0.20, 0.145, 0.08), vec3f(0.05, 0.035, 0.02), smoothstep(0.0, 3.0, q.y)) * (1.2 - abs(q.x) / w * 0.5); }
        let h = length(vec2f(max(abs(q.x) - w + 4.0, 0.0), (q.y - 3.4) * 1.3));
        c = mix(c, mix(vec3f(1.0), S.glow.rgb, 0.3) * 1.6, 1.0 - smoothstep(0.6, 1.15, h));
        c += S.glow.rgb * (0.30 * exp(-h * 0.42) + 0.07 * exp(-h * 0.11)) * step(0.0, q.y);
    }
    return c;
}

// The film the picture is taken on, and back: for a color that has to come out as it is.
fn film(v: vec3f) -> vec3f { let c = max(v - 0.003, vec3f(0.0)); let x = max(c - 0.42, vec3f(0.0)); return min(c, vec3f(0.42)) + x / (1.0 + x * 1.35); }
fn unfilm(v: vec3f) -> vec3f { let x = max(v - 0.42, vec3f(0.0)); return min(v, vec3f(0.42)) + x / (1.0 - x * 1.35) + 0.003; }

// Which way the surface faces. Most of a book is flat or round, and there it is known.
fn facing(h: Hit, l: vec3f) -> vec3f {
    let bk = S.books[h.book]; let t = bk.u.w; let y = min(l.y, bk.v.w - l.y); let b = bulge(t);
    if (y > 0.7) {
        if (h.part == 2.0 && l.x > t * 0.5 - 0.03 && l.z > b + 3.9 && l.z < bk.w.w - 0.7) { return bk.u.xyz; }
        if (h.part == 1.0) {
            let hw = t * 0.5 - 0.35; let r = (hw * hw + b * b) / (2.0 * b);
            if (abs(l.x) < hw - 0.3 && l.z < b) { return normalize(bk.u.xyz * l.x + bk.w.xyz * (l.z - r)); }
        }
    }
    let e = 0.03;
    let n = vec3f(near(h.book, l + vec3f(e, 0.0, 0.0)).x - near(h.book, l - vec3f(e, 0.0, 0.0)).x,
        near(h.book, l + vec3f(0.0, e, 0.0)).x - near(h.book, l - vec3f(0.0, e, 0.0)).x,
        near(h.book, l + vec3f(0.0, 0.0, e)).x - near(h.book, l - vec3f(0.0, 0.0, e)).x);
    return normalize(bk.u.xyz * n.x + bk.v.xyz * n.y + bk.w.xyz * n.z);
}

fn see_book(h: Hit, o: vec3f, d: vec3f) -> vec3f {
    let bk = S.books[h.book]; let p = o + d * h.t; let l = inside(h.book, p);
    var n = facing(h, l);
    let at = reach(h.book * 8 + i32(h.part), p, n);
    let m = paint(h.book, h.part, l, n);
    let tooth = (noise(l.yz * 5.0 + l.x * 5.0) + noise(vec2f(l.x * 6.0, l.y * 6.0)) - 1.0) * m.cloth;
    var a = m.c * 0.86 * (1.0 + tooth * 0.045);
    // Handled edges are a little lighter.
    a = mix(a, a * 1.06 + 0.012, m.cloth * (1.0 - smoothstep(0.0, 0.8, min(l.y, bk.v.w - l.y))));
    // On a cover the light is the same in all of the dot.
    let pressed = dot(m.bend, m.bend) > 0.0;
    if (!pressed && dot(n, lit[at].n) > 0.9999) { return a * lit[at].all + lit[at].shine * m.cloth; }
    n = normalize(n + m.bend);
    var c = a * light_with(at, p, n, true) + lit[at].shine * m.cloth;
    if (m.foil > 0.0) {
        let w = pow(max(dot(normalize(KEY - d), n), 0.0), 7.0);
        c = mix(c, c * mix(0.74, 1.42, w) + bk.ink.rgb * w * w * 0.10, m.foil);
        for (var i = 0; i < i32(S.board.w); i++) {
            let f = S.lamps[i].xyz - p; let r = normalize(normalize(f) - d);
            c += bk.ink.rgb * S.lamp.rgb * S.lamps[i].w / (1.0 + dot(f, f) / 9000.0) * m.foil * pow(max(dot(r, n), 0.0), 12.0) * 0.22;
        }
    }
    return c;
}

// What is met at a point of the plane: a number for the surface, below 0 for wood and walls, 0 for nothing.
struct Met { id: i32, d: vec3f, h: Hit, f: Flat }
fn meet(s: vec2f) -> Met {
    let alone = S.how.w == 1.0; let o = S.eye.xyz;
    var m = Met(0, normalize(vec3f(s, 0.0) - o), Hit(1e5, -1, 0.0), Flat(1e5, vec3f(0.0), 0));
    if (!alone) {
        if (s.y < 0.0 || (S.eye.w == 0.0 && (s.x < 0.0 || s.x > S.box.x || s.y > S.box.y))) { m.id = -10; return m; }
        m.f = walls(o, m.d); m.id = -1 - m.f.side;
    }
    m.h = march(o, m.d, m.f.t);
    if (m.h.book >= 0) { m.id = m.h.book * 8 + i32(m.h.part) + 1; }
    return m;
}

// Its color; a = 0 where there is nothing.
fn see(m: Met, s: vec2f, dot0: vec2f) -> vec4f {
    let bare = S.box.w == 1.0; let o = S.eye.xyz; let d = m.d; let f = m.f;
    if (m.id == 0) { return vec4f(0.0); }
    if (m.id == -10) { return vec4f(select(front(s), unfilm(S.board.rgb), bare), 1.0); }
    if (m.id > 0) { return vec4f(see_book(m.h, o, d), 1.0); }
    let p = o + d * f.t;
    if (bare) { return vec4f(unfilm(S.wall.rgb * mix(1.0, corners(p, f.n), 0.45 * step(0.5, f32(f.side == 1 || f.side == 2)))), 1.0); }
    let foot = 1.0 / S.how.x; let x = p.x + S.how.y; let seed = S.lamp.w; var k: vec2f; var a: vec3f;
    if (f.side == 1) { k = plank(vec2f(x, p.z * 0.9 + 4.0), seed + 1.0, 60.0, foot * 3.2); a = stain(S.board.rgb, k.x); }
    else if (f.side == 2) { k = plank(vec2f(x, p.y), seed + 2.0, 170.0, foot); a = stain(S.wall.rgb, k.x * 0.8); }
    else if (f.side == 3) { k = plank(vec2f(p.y + S.how.z, p.z), seed + 5.0, 90.0, foot * 2.0); a = stain(S.board.rgb * 0.8, k.x); }
    else { k = plank(vec2f(x, p.z + 20.0), seed + 7.0, 90.0, foot * 3.2); a = stain(S.board.rgb * 0.8, k.x); }
    let lit_at = reach(-1 - f.side, p, f.n);
    var c = a * lit[lit_at].all;
    if (f.side == 1) {
        // Waxed: what stands on it shows in it, faintly, and the lamp glows in the grain.
        let n = normalize(f.n + vec3f(0.0, 0.0, k.y * 0.25));
        let r = normalize(reflect(d, n) + vec3f((hash(dot0 * 0.91) - 0.5) * 0.07, 0.0, (hash(dot0 * 0.57) - 0.5) * 0.07));
        let q = march(p + vec3f(0.0, 0.03, 0.0), r, 30.0);
        if (q.book >= 0) {
            let at = p + r * q.t; let b = paint(q.book, q.part, inside(q.book, at), vec3f(0.0, 0.0, -1.0)).c;
            c = mix(c, b * light_with(lit_at, at, vec3f(0.0, 0.0, -1.0), false), (0.05 + 0.6 * pow(1.0 - max(dot(-d, f.n), 0.0), 4.0)) * 0.55 * exp(-q.t * 0.10));
        }
        for (var i = 0; i < i32(S.board.w); i++) { c += S.lamp.rgb * pow(max(dot(normalize(normalize(S.lamps[i].xyz - p) - d), n), 0.0), 26.0) * 0.05 * lit[lit_at].lamps[i]; }
    }
    return vec4f(c, 1.0);
}

@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0.0, 1.0); }

fn sample(m: Met, s: vec2f, at: vec2f) -> vec4f {
    var c = see(m, s, at);
    if (c.a == 0.0) { return c; }
    if (S.how.w != 1.0 && S.box.w != 1.0 && s.y > S.box.y - 26.0 && s.y <= S.box.y) { c = vec4f(hang_lamps(s, c.rgb), 1.0); }
    return vec4f(pow(film(max(c.rgb, vec3f(0.0))), vec3f(1.0 / 2.2)), 1.0);
}

@fragment fn picture(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let dot0 = floor(at.xy) - S.tile.xy; let n = i32(S.glow.w); lit_n = 0; var sum = vec4f(0.0); var same = true; var id = 0;
    // First the samples from corner to corner. They are all it takes where there is only wood: grain
    // changes along one way only, and each of them is in another row and column.
    for (var i = 0; i < n; i++) {
        let q = (dot0 + (vec2f(f32(i)) + 0.5) / f32(n)) / S.how.x; let s = vec2f(S.tile.z + q.x, S.tile.w - q.y);
        let m = meet(s); if (i == 0) { id = m.id; } else if (m.id != id) { same = false; }
        sum += sample(m, s, at.xy);
    }
    if (same && id <= 0) {
        for (var i = 0; i < 2; i++) {
            let e = 0.5 / f32(n); let q = (dot0 + select(vec2f(e, 1.0 - e), vec2f(1.0 - e, e), i == 0)) / S.how.x;
            if (meet(vec2f(S.tile.z + q.x, S.tile.w - q.y)).id != id) { same = false; }
        }
    } else { same = false; }
    var all = f32(n);
    if (!same) {
        for (var j = 0; j < n; j++) { for (var i = 0; i < n; i++) {
            if (i == j) { continue; }
            let q = (dot0 + (vec2f(f32(i), f32(j)) + 0.5) / f32(n)) / S.how.x; let s = vec2f(S.tile.z + q.x, S.tile.w - q.y);
            sum += sample(meet(s), s, at.xy);
        } }
        all = f32(n * n);
    }
    if (sum.a == 0.0) { return vec4f(0.0); }
    // A little noise hides the steps between the colors a screen has.
    let grit = select((hash(at.xy) - 0.5) / 255.0, 0.0, S.box.w == 1.0);
    return vec4f(clamp(sum.rgb / sum.a + grit, vec3f(0.0), vec3f(1.0)), sum.a / all);
}
