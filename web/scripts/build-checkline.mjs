// Draws the checking line on the sign-in page and writes components/checkline.art.ts.
// Uses the drawing kit of the "anatomy" agent skill (MIT, github.com/wheresryan22/anatomy):
//   node scripts/build-checkline.mjs <folder of the anatomy skill>
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const k = await import(pathToFileURL(join(process.argv[2], "kit/iso-kit.mjs")).href);

const W = 680, H = 520;
const PLATE = { x: -178, y: -58, w: 340, d: 156, r: 16 };
const GATES = [-92, -28, 36];
const NAMES = ["GENES", "KIDNEYS", "ALLERGY"];
const BELT = 14, DESK = { x: 78, y: 40, w: 66, d: 46, r: 5 };
const TRAY = { x: -14, y: 42, w: 40, d: 42, r: 5 };
const P = k.fitProjection([...k.boxCorners(PLATE, -20, 0), [36, -40, 98], [-92, 36, 98]], W, H, { pad: 14, azimuth: 40, elevation: 32 });
const at = (p) => k.iso(p, P);
const S = (p, o) => k.solidSvg(p, o);
const L = (d, o) => k.lineSvg(d, o);
const D = (pts, o) => k.dotsSvg(pts, o);
const byDepth = (pts) => [...pts].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
const g = (cls, body, extra = "") => `<g class="${cls}"${extra}>${body}</g>`;

function base() {
  const o = [`<path class="iso-halo" d="${k.haloOf(PLATE, -20, 14, P)}"/>`];
  for (const [x, y] of byDepth(k.corners(PLATE, 24))) {
    o.push(S(k.cylinder(x, y, 9, -20, 2, P, 28), { tone: "lo" }), S(k.cylinder(x, y, 7, -18, 5, P, 28), { tone: "mid" }));
  }
  o.push(S(k.slabOf(PLATE, -13, 13, P, 10, 2), { tone: "mid" }));
  o.push(L(k.planOutline(k.insetPlan(PLATE, 6), 0, P), { tone: "lo" }));
  const sc = k.corners(PLATE, 14);
  o.push(L(sc.map(([x, y]) => k.ring(x, y, 2.6, 0, P, 18)).join(""), { tone: "lo" }), D(sc.map(([x, y]) => at([x, y, 0])), { size: 0.7 }));
  const rule = { x: -160, y: 84, w: 120, d: 8, r: 1 };
  o.push(S(k.slabOf(rule, 0, 0.8, P, 3), { tone: "lo", crease: "none" }));
  const t = k.topTicks(rule.x + 4, rule.x + rule.w - 4, 4, 5, rule.y + 0.8, 0.8, [2.2, 4.4], P);
  o.push(L(t.minor, { tone: "lo" }), L(t.major, { tone: "mid" }));
  return o.join("");
}

function belt() {
  const o = [];
  for (const x of [-150, -60, 4, 92, 134]) for (const y of [-19, 15]) {
    o.push(S(k.slabOf({ x: x - 3, y, w: 6, d: 4, r: 1 }, 0, 7, P, 3), { tone: "lo" }));
  }
  const frame = { x: -166, y: -23, w: 316, d: 46, r: 6 };
  o.push(S(k.slabOf(frame, 5, 6, P, 6, 0.8), { tone: "mid" }));
  o.push(D(Array.from({ length: 17 }, (_, i) => at([-156 + i * 18.5, 23, 8])), { size: 0.7 }));
  const top = { x: -163, y: -19, w: 310, d: 38, r: 5 };
  o.push(g("cl-belt", S(k.slabOf(top, 11, 3, P, 6), { tone: "mid" })));
  o.push(`<clipPath id="cl-top"><path d="${k.planOutline(k.insetPlan(top, 1), BELT, P)}"/></clipPath>`);
  const seams = Array.from({ length: 25 }, (_, i) => k.lineOnTop([-182 + i * 14, -19], [-182 + i * 14, 19], BELT, P)).join("");
  o.push(`<g clip-path="url(#cl-top)"><g data-p="seams">${L(seams, { tone: "faint" })}</g></g>`);
  return o.join("");
}

const post = (x, y) => S(k.slabOf({ x: x - 5, y: y - 5, w: 10, d: 10, r: 2 }, 0, 5, P, 4, 0.6), { tone: "mid" })
  + S(k.slabOf({ x: x - 3.6, y: y - 3.6, w: 7.2, d: 7.2, r: 1.4 }, 5, 65, P, 4), { tone: "mid" })
  + D([at([x + 5, y, 2.6])], { size: 0.7 })
  + L([18, 30, 42, 54].map((z) => k.segment([x + 3.6, y - 1.6, z], [x + 3.6, y + 1.6, z], P)).join(""), { tone: "lo" });

function gateFront(x, i) {
  const o = [post(x, 30)];
  const beam = { x: x - 8, y: -38, w: 16, d: 76, r: 3 };
  o.push(S(k.slabOf(beam, 70, 19, P, 5, 1), { tone: "hi", lit: true }));
  o.push(k.faceTextSvg(k.sideMatrix([x + 8.1, 0], 76, P, "x"), NAMES[i], { size: 10.5, tone: "hi", anchor: "middle" }));
  o.push(D([at([x + 8, -33, 80]), at([x + 8, 33, 80])], { size: 0.8, tone: "hi" }));
  o.push(S(k.cylinder(x, 0, 6.4, 89, 2.4, P, 28), { tone: "mid" }));
  const [gx, gy] = at([x, 0, 96]);
  o.push(g("cl-lamp", `<circle class="cl-glow" cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="25"/>` + S(k.cylinder(x, 0, 4.8, 91.4, 7, P, 28, 1.6), { tone: "hi" }), ` data-p="lamp${i}" data-s="idle"`));
  return o.join("");
}

function tray() {
  const { x, y, w, d } = TRAY;
  const back = S(k.slabOf(TRAY, 0, 3, P, 5), { tone: "mid" })
    + S(k.slabOf({ x, y, w, d: 2.6, r: 1 }, 3, 9, P, 3), { tone: "mid" }) + S(k.slabOf({ x, y, w: 2.6, d, r: 1 }, 3, 9, P, 3), { tone: "mid" });
  const front = S(k.slabOf({ x, y: y + d - 2.6, w, d: 2.6, r: 1 }, 3, 9, P, 3), { tone: "mid" }) + S(k.slabOf({ x: x + w - 2.6, y, w: 2.6, d, r: 1 }, 3, 9, P, 3), { tone: "mid" });
  return [g("cl-tray", back), g("cl-tray", front)];
}

const arm = () => g("cl-arm", S(k.slabOf({ x: GATES[2] - 17, y: -30, w: 5, d: 62, r: 1.6 }, 22, 8, P, 3, 0.8), { tone: "hi" })
  + L([-22, -8, 6, 20].map((y) => k.segment([GATES[2] - 12, y, 22], [GATES[2] - 12, y + 8, 30], P)).join(""), { tone: "hi" }), ` data-p="arm"`);

const bottle = (id) => g(`cl-bottle cl-${id}`, `<path class="iso-halo cl-shadow" d="${k.haloOf({ x: -11, y: -11, w: 22, d: 22, r: 11 }, 0, 0.1, P)}"/>`
  + S(k.cylinder(0, 0, 12, 0, 25, P, 40, 1.6), { tone: "hi", crease: "none" })
  + g("cl-label", S(k.cylinder(0, 0, 12.3, 5, 13, P, 40), { tone: "lo", crease: "none" }))
  + L(k.segment([12.3 * Math.cos(0.72), 12.3 * Math.sin(0.72), 8], [12.3 * Math.cos(0.72), 12.3 * Math.sin(0.72), 15], P) + k.sideArc(0, 0, 12.3, 11.5, P, 24).replace(/^/, ""), { tone: "faint" })
  + g("cl-cap", S(k.cylinder(0, 0, 9.4, 25, 9, P, 36, 1.2), { tone: "hi", crease: "lo" }) + L(k.knurl(0, 0, 9.4, 26, 33, 34, P), { tone: "lo" })), ` data-p="${id}"`);

function desk() {
  const o = [S(k.slabOf(DESK, 0, 5, P, 6, 1), { tone: "mid" })];
  const paper = { x: DESK.x + 6, y: DESK.y + 5, w: DESK.w - 12, d: DESK.d - 10, r: 1.4 };
  o.push(g("cl-paper", S(k.slabOf(paper, 5, 1, P, 3), { tone: "hi" })));
  const z = 6.05;
  o.push(L([10, 15, 20].map((v, i) => k.lineOnTop([paper.x + 6, paper.y + v - 4], [paper.x + [40, 46, 30][i], paper.y + v - 4], z, P)).join(""), { tone: "lo" }));
  o.push(L(k.lineOnTop([paper.x + 6, paper.y + 30], [paper.x + 47, paper.y + 30], z, P), { tone: "lo" }));
  o.push(S(k.slabOf({ x: DESK.x + 25, y: DESK.y + 1.5, w: 16, d: 6, r: 1.5 }, 6, 2.4, P, 3), { tone: "mid" }));
  const sig = Array.from({ length: 46 }, (_, i) => { const u = i / 45; return [paper.x + 9 + u * 33, paper.y + 26.5 + Math.sin(u * 19) * (4.6 - u * 3) - (u > 0.86 ? (u - 0.86) * 12 : 0)]; });
  const pts = sig.map(([x, y]) => at([x, y, z]));
  o.push(`<path class="cl-sign" data-p="sign" pathLength="1" d="${k.onTop(sig, z, P)}"/>`);
  const [px, py] = [0, 0];
  o.push(`<g class="cl-pen" data-p="pen"><path class="cl-nib" d="M${px} ${py}l3 -9l5 2.6z"/><path class="cl-barrel" d="M3 -9L22 -46a3 3 0 0 1 5.4 2.8L8 -6.4z"/></g>`);
  return [o.join(""), pts.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)])];
}

const [trayBack, trayFront] = tray();
const [deskSvg, signPath] = desk();
const svg = `<svg class="iso iso-svg checkline" viewBox="0 0 ${W} ${H}" role="img" aria-label="A checking line. A medicine rides a belt through three gates: genes, kidneys and allergy. One passes and a person signs for it. The next is stopped at the allergy gate and set aside.">`
  + base() + belt() + GATES.map((x) => post(x, -30)).join("") + trayBack
  + `<g data-p="behind">${bottle("safe")}${bottle("unsafe")}</g>` + arm()
  + GATES.map(gateFront).join("") + deskSvg + `<g data-p="front"></g>` + trayFront + `</svg>`;

const o = at([0, 0, 0]), u = (p) => { const q = at(p); return [q[0] - o[0], q[1] - o[1]].map((n) => +(n / 100).toFixed(4)); };
const iso = { x: u([100, 0, 0]), y: u([0, 100, 0]), z: u([0, 0, 100]) };
const css = k.ISO_CSS.split("\n").filter((l) => /^\.iso-(svg|fill|solid|shade|top|halo|line|dots|face)/.test(l)).join("\n");
writeFileSync(new URL("../components/checkline.art.ts", import.meta.url),
  `// Generated by scripts/build-checkline.mjs. Do not edit by hand.\nexport const ART = ${JSON.stringify(svg)};\nexport const ART_CSS = ${JSON.stringify(css)};\nexport const ISO = ${JSON.stringify(iso)};\nexport const SIGN = ${JSON.stringify(signPath)};\nexport const GATES = ${JSON.stringify(GATES)};\n`);
console.log((svg.length / 1024).toFixed(0) + " KB", (svg.match(/iso-solid/g) || []).length + " solids", (svg.match(/<path/g) || []).length + " paths", iso);
