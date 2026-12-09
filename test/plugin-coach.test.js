/**
 * Behaviour tests for the workflow coach in the bridge plugin: plan_model, the
 * `progress` / `next` lines every result carries, the build-in-passes and
 * texturing gates, bevel_cubes and generate_array {on}. The real plugin code,
 * loaded into a vm with stubbed Blockbench globals (see plugin-shapes.test.js).
 *
 *   npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "..", "plugin", "blockbench_mcp.js"), "utf8");
const REGISTER = "Plugin.register(PLUGIN_ID, {";
assert.ok(source.includes(REGISTER), "plugin registration call moved — update this harness");
const INTERNALS = [
  "dispatch", "flowState", "coachAdvice", "coachAfter", "texturingGate", "planProgress", "modelProblems",
  "findZFighting", "findHiddenCubes", "findFloatingParts", "cubeWorldInfo", "guessKind", "MODEL_KINDS", "GUIDES", "QUADRUPED_BUILDS",
];
const instrumented = source.replace(
  REGISTER,
  "globalThis.__MCP_COMMANDS__ = commands;\n" +
    `globalThis.__MCP_INTERNALS__ = { ${INTERNALS.join(", ")} };\n` + REGISTER
);

const FACE_DIRS = ["north", "south", "east", "west", "up", "down"];

function loadPlugin() {
  let seq = 0;
  const uuid = (p) => `${p}-${String(++seq).padStart(5, "0")}`;
  const detach = (node) => {
    if (node.parent && node.parent !== "root") node.parent.children = node.parent.children.filter((c) => c !== node);
  };
  class Group {
    static all = [];
    constructor(data = {}) {
      this.name = data.name || "group";
      this.origin = (data.origin || [0, 0, 0]).slice();
      this.rotation = (data.rotation || [0, 0, 0]).slice();
      this.children = [];
      this.parent = "root";
      this.uuid = uuid("g");
    }
    init() { Group.all.push(this); return this; }
    addTo(parent) {
      detach(this);
      if (parent && parent !== "root") { this.parent = parent; parent.children.push(this); } else this.parent = "root";
      return this;
    }
    forEachChild(fn, type) {
      const walk = (n) => n.children.forEach((c) => { if (!type || c instanceof type) fn(c); if (c.children) walk(c); });
      walk(this);
    }
  }
  class Cube {
    static all = [];
    constructor(data = {}) {
      this.name = data.name || "cube";
      this.from = (data.from || [0, 0, 0]).slice();
      this.to = (data.to || [1, 1, 1]).slice();
      this.origin = (data.origin || this.from).slice();
      this.rotation = (data.rotation || [0, 0, 0]).slice();
      this.inflate = data.inflate || 0;
      this.box_uv = data.box_uv;
      this.faces = {};
      FACE_DIRS.forEach((d) => { this.faces[d] = { uv: [0, 0, 0, 0], texture: null }; });
      this.parent = "root";
      this.uuid = uuid("c");
    }
    init() { Cube.all.push(this); return this; }
    addTo(parent) {
      detach(this);
      if (parent && parent !== "root") { this.parent = parent; parent.children.push(this); } else this.parent = "root";
      return this;
    }
    remove() { detach(this); const i = Cube.all.indexOf(this); if (i >= 0) Cube.all.splice(i, 1); }
    applyTexture() {}
  }
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, Buffer,
    isApp: true,
    Plugin: { register() {} },
    Blockbench: { version: "5.2.4", showQuickMessage() {} },
    Project: { name: "test", geometry_name: "test", texture_width: 64, texture_height: 64 },
    Format: { id: "free", box_uv: false, animation_mode: false },
    Formats: {},
    Mode: { selected: { id: "edit" } },
    Texture: Object.assign([], { all: [], getDefault: () => null }),
    Animation: { all: [] },
    Undo: { initEdit() {}, finishEdit() {}, cancelEdit() {} },
    Canvas: { updateAll() {} },
    Outliner: { root: [], get elements() { return Cube.all; } },
    Group,
    Cube,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(instrumented, sandbox, { filename: "blockbench_mcp.js" });
  const I = sandbox.__MCP_INTERNALS__;
  /** Mark the project as one started in this session, the way new_project does. */
  const startFresh = () => { I.flowState().fresh = true; };
  /** What a successful screenshot_views does to the workflow state. */
  const look = () => I.coachAfter("screenshot_views", {}, { count: 1 });
  return { commands: sandbox.__MCP_COMMANDS__, I, Cube, Group, sandbox, startFresh, look };
}

const WOLF_PARTS = [
  { name: "body_chest", layer: "mass" }, { name: "body_mid", layer: "mass" }, { name: "body_rear", layer: "mass" },
  { name: "neck", layer: "mass" }, { name: "head", layer: "mass" }, { name: "muzzle", layer: "mass" },
  { name: "jaw", layer: "mass" }, { name: "legs", layer: "mass" }, { name: "paws", layer: "mass" }, { name: "tail", layer: "mass" },
  { name: "ears", layer: "detail" }, { name: "eyes", layer: "detail" }, { name: "nose", layer: "detail" },
  { name: "brow", layer: "detail" }, { name: "teeth", layer: "detail" }, { name: "claws", layer: "detail" },
  { name: "bone_mask", layer: "shell" }, { name: "neck_ruff", layer: "shell" }, { name: "back_fur", layer: "shell" },
  { name: "shoulder_pad", layer: "shell" }, { name: "hip_pad", layer: "shell" }, { name: "rune_glow", layer: "detail" },
];
const WOLF = {
  subject: "dire wolf with a bone mask", kind: "creature", parts: WOLF_PARTS,
  materials: { coat: "#5b6470", belly: "#c9d0d6", bone: "#e4dcc8", rune: "#7fe9ff" }, motifs: ["frost rune", "bone shard"],
};
const plain = (v) => JSON.parse(JSON.stringify(v));
const row = (prefix, n, y = 0) => Array.from({ length: n }, (_, i) => ({ name: `${prefix}_${i}`, from: [i * 1.5, y, 0], to: [i * 1.5 + 1, y + 1, 1] }));

// --- plan_model -------------------------------------------------------------

test("plan_model refuses a plan that is three boxes, and says what a creature is missing", () => {
  const { commands } = loadPlugin();
  assert.throws(
    () => commands.plan_model({ subject: "wolf", kind: "creature", parts: ["body", "head", "legs"] }),
    (e) => /Plan too thin: 3 part/.test(e.message) && /at least 20/.test(e.message) && /eyes/.test(e.message) && /tail/.test(e.message)
  );
  assert.throws(() => commands.plan_model({ subject: "wolf", parts: ["a"] }), /kind is required/);
  assert.throws(() => commands.plan_model({ kind: "creature", parts: ["a"] }), /subject is required/);
});

test("plan_model refuses a plan that is all primary masses", () => {
  const { commands } = loadPlugin();
  const parts = Array.from({ length: 22 }, (_, i) => ({ name: `block_${String.fromCharCode(97 + i)}`, layer: "mass" }));
  assert.throws(() => commands.plan_model({ subject: "golem", kind: "creature", parts }), /all blockout/);
});

test("plan_model accepts a real plan: budget, a tool per part, the palette and the playbook", () => {
  const { commands, sandbox, I } = loadPlugin();
  const res = commands.plan_model(WOLF);
  assert.equal(res.accepted, true);
  assert.equal(res.kind, "creature");
  assert.deepEqual([res.budget.minimum_cubes, res.budget.target_cubes], plain(I.MODEL_KINDS.creature.cubes.standard));
  assert.equal(res.parts.length, WOLF_PARTS.length);
  const tool = (name) => res.parts.find((p) => p.name === name).build_with;
  assert.match(tool("tail"), /extrude_chain/);
  assert.match(tool("back_fur"), /generate_array/);
  assert.match(tool("body_chest"), /add_cubes/, "a chest is a body mass, not a treasure chest");
  assert.deepEqual(plain(res.palette), ["$coat", "$belly", "$bone", "$rune"]);
  assert.ok(sandbox.Project.mcp_palette.coat, "materials become the project palette");
  assert.equal(res.playbook, I.GUIDES.creature, "the creature playbook rides along");
  assert.equal(sandbox.Project.mcp_plan.min_cubes, res.budget.minimum_cubes);
});

test("plan_model understands aliases, plain-string parts and detail levels", () => {
  const { commands } = loadPlugin();
  const parts = ["blade (mass)", "blade_edge (shell)", "fuller: a groove down the middle", "guard", "guard_tip (detail)", "grip", "grip_wrap", "pommel", "pommel_gem", "rune_inlay"];
  const res = commands.plan_model({ subject: "runed longsword", kind: "tool", detail: "low", parts: parts.slice(0, 7) });
  assert.equal(res.kind, "weapon");
  assert.equal(res.detail, "simple");
  const full = commands.plan_model({ subject: "runed longsword", kind: "weapon", parts });
  assert.equal(full.parts.find((p) => p.name === "fuller").layer, "detail", "an unlabelled part gets its layer from its name");
  assert.equal(full.parts.find((p) => p.name === "blade_edge").layer, "shell");
  assert.match(full.parts.find((p) => p.name === "blade").build_with, /voxelize_matrix/);
});

// --- progress and next ------------------------------------------------------

test("every coached result ends with progress and next; a new model is told to plan first", async () => {
  const { I, startFresh } = loadPlugin();
  startFresh();
  const res = await I.dispatch("add_cubes", { cubes: [{ name: "a", from: [0, 0, 0], to: [2, 2, 2] }] });
  assert.equal(res.created, 1);
  assert.match(res.next, /^PLAN FIRST: plan_model/);
  assert.match(res.progress, /no plan yet/);
  assert.equal(Object.keys(res).pop(), "next", "next is the last thing in the result");
});

test("progress counts planned parts by cube name, across plurals", async () => {
  const { I, commands, startFresh } = loadPlugin();
  startFresh();
  commands.plan_model(WOLF);
  commands.add_cubes({
    cubes: [
      { name: "leg_upper_front_right", from: [0, 0, 0], to: [1, 4, 1] },
      { name: "tooth_3", from: [3, 0, 0], to: [3.4, 0.6, 0.4] },
      { name: "eye_glow_left", from: [5, 0, 0], to: [5.5, 0.5, 0.5] },
      { name: "paw_back_left", from: [7, 0, 0], to: [8, 1, 2] },
    ],
  });
  const pp = I.planProgress();
  assert.equal(pp.built, 4);
  for (const built of ["legs", "teeth", "eyes", "paws"]) assert.ok(!pp.missing.includes(built), `${built} should count as built`);
  assert.ok(pp.missing.includes("muzzle"));
  const res = await I.dispatch("get_status", {});
  assert.match(res.next, /^KEEP BUILDING\. Planned parts with no cube named after them yet: /);
  assert.match(res.next, /texturing is refused under the minimum/);
  assert.match(res.progress, /4 cubes \(minimum 90, aim for 130\), 4\/22 planned parts built/);
});

test("the coach walks build -> look -> check -> audit -> texture", () => {
  const { I, commands, startFresh, look } = loadPlugin();
  startFresh();
  commands.plan_model({ subject: "crate", kind: "prop", parts: ["box", "lid", "frame_trim", "corner_bracket", "hinge", "latch", "handle", "feet", "plank_band", "nail"] });
  commands.add_cubes({ cubes: row("plank", 20) });
  I.coachAfter("add_cubes", {}, {});
  assert.equal(I.coachAdvice().stage, "look", "20 cubes nobody has seen: look first");
  look();
  assert.equal(I.coachAdvice().stage, "build", "under the minimum and parts missing");
  commands.add_cubes({ cubes: ["box", "lid", "frame_trim", "corner_bracket", "hinge", "latch", "handle", "feet", "plank_band", "nail"].map((n, i) => ({ name: n, from: [i * 2, 3, 0], to: [i * 2 + 1, 4, 1] })) });
  commands.add_cubes({ cubes: row("stud", 10, 6) });
  I.coachAfter("add_cubes", {}, {});
  assert.equal(I.coachAdvice().stage, "check");
  I.coachAfter("check_model", {}, { geometry_issues: 0 });
  assert.equal(I.coachAdvice().stage, "look", "geometry changed since the last look");
  look();
  assert.equal(I.coachAdvice().stage, "audit");
  I.coachAfter("audit_complexity", {}, { ready_for_texturing: true });
  const a = I.coachAdvice();
  assert.equal(a.stage, "texture");
  assert.match(a.next, /make_palette|pack_uv/);
});

// --- gates ------------------------------------------------------------------

test("a whole model in one add_cubes call is refused, and nothing is created", async () => {
  const { I, Cube, startFresh } = loadPlugin();
  startFresh();
  await assert.rejects(
    I.dispatch("add_cubes", { cubes: row("bit", 61) }),
    /add_cubes refused: 61 cubes in one call.*PASSES of at most 60.*Nothing was created/s
  );
  assert.equal(Cube.all.length, 0);
  // A mirrored spec counts as two.
  await assert.rejects(I.dispatch("add_cubes", { cubes: row("bit", 31).map((c) => ({ ...c, mirror: true })) }), /62 cubes in one call/);
  const ok = await I.dispatch("add_cubes", { cubes: row("bit", 60) });
  assert.equal(ok.created, 60);
  const forced = await I.dispatch("add_cubes", { cubes: row("more", 61, 4), force: true });
  assert.equal(forced.created, 61);
});

test("building on is refused while 80 cubes are unseen, until the model is looked at", async () => {
  const { I, startFresh, look } = loadPlugin();
  startFresh();
  await I.dispatch("add_cubes", { cubes: row("a", 50) });
  const second = await I.dispatch("add_cubes", { cubes: row("b", 40, 3) });
  assert.match(second.next, /^LOOK NOW: screenshot_views/);
  await assert.rejects(I.dispatch("add_cubes", { cubes: row("c", 5, 6) }), /refused: 90 cubes have been added since you last LOOKED.*never looked/s);
  look();
  const third = await I.dispatch("add_cubes", { cubes: row("c", 5, 6) });
  assert.equal(third.created, 5);
});

test("the very same build call twice in a row is refused instead of stacking a copy", async () => {
  const { I, Cube } = loadPlugin();
  await I.dispatch("add_cubes", { cubes: [{ name: "back", from: [-4, 10, -8], to: [4, 14, 8] }] });
  const scatter = { on: { cube: "back", face: "top" }, count: 6, element_size: [2, 1, 2], name_prefix: "moss", seed: 5 };
  const first = await I.dispatch("generate_array", scatter);
  assert.equal(first.created, 6);
  await assert.rejects(I.dispatch("generate_array", { ...scatter }), /refused: this exact call already ran and created 6 cube/);
  assert.equal(Cube.all.length, 7, "no second copy");
  // A different seed, or the same call after the first set was removed, goes through.
  assert.equal((await I.dispatch("generate_array", { ...scatter, seed: 6, name_prefix: "moss_b" })).created, 6);
  Cube.all.filter((c) => /^moss_b/.test(c.name)).forEach((c) => c.remove());
  assert.equal((await I.dispatch("generate_array", { ...scatter, seed: 6, name_prefix: "moss_b" })).created, 6);
  // force lets the call through; plain cubes then really are added twice.
  const cube = { cubes: [{ name: "knob", from: [0, 20, 0], to: [1, 21, 1] }] };
  await I.dispatch("add_cubes", cube);
  await assert.rejects(I.dispatch("add_cubes", { ...cube }), /this exact call already ran/);
  assert.equal((await I.dispatch("add_cubes", { ...cube, force: true })).created, 1);
});

test("in an animated format, cubes built outside every bone are called out at once", async () => {
  const { I, commands, sandbox } = loadPlugin();
  sandbox.Format.animation_mode = true;
  commands.add_group({ name: "body", origin: [0, 8, 0] });
  const loose = await I.dispatch("add_cubes", { cubes: [{ name: "rune_1", from: [4, 8, 0], to: [4.5, 9, 1] }, { name: "rune_2", from: [4, 10, 0], to: [4.5, 11, 1] }] });
  assert.match(loose.no_bone, /2 new cube\(s\) are in NO bone \(rune_1, rune_2\).*parent:"<bone>" to this tool \(bones: body\)/);
  const inBone = await I.dispatch("add_cubes", { cubes: [{ name: "torso", from: [-4, 4, -2], to: [4, 12, 2], parent: "body" }] });
  assert.equal(inBone.no_bone, undefined);
});

test("a project that was loaded, not started here, is never gated", async () => {
  const { I, commands } = loadPlugin();
  const res = await I.dispatch("add_cubes", { cubes: row("bit", 90) });
  assert.equal(res.created, 90);
  assert.doesNotThrow(() => I.texturingGate({}, "detail_cubes"));
  assert.equal(typeof commands.plan_model, "function");
});

test("texturing is refused without a plan, under the minimum, and before a look", () => {
  const { I, commands, startFresh, look } = loadPlugin();
  startFresh();
  commands.add_cubes({ cubes: row("bit", 8) });
  assert.throws(() => I.texturingGate({}, "detail_cubes"), /refused: this model has no plan and only 8 cubes.*plan_model/s);
  commands.plan_model(WOLF);
  assert.throws(() => I.texturingGate({}, "detail_cubes"), /still a blockout of a creature.*minimum 90.*Planned parts not built yet/s);
  assert.doesNotThrow(() => I.texturingGate({ force: true }, "detail_cubes"), "force overrides");
  assert.doesNotThrow(() => I.texturingGate({ cubes: ["bit_0"] }, "detail_cubes"), "touching up named cubes is never gated");
  commands.add_cubes({ cubes: row("fur", 45, 3) });
  commands.add_cubes({ cubes: row("tuft", 45, 6) });
  assert.throws(() => I.texturingGate({}, "detail_cubes"), /you have not LOOKED at this model yet/);
  look();
  assert.doesNotThrow(() => I.texturingGate({}, "detail_cubes"));
});

// --- problems ride on every look --------------------------------------------

test("a look reports the z-fighting and floating parts a still picture hides", () => {
  const { I, commands, startFresh } = loadPlugin();
  startFresh();
  commands.add_cubes({
    fix_z_fighting: false,
    cubes: [
      { name: "torso", from: [0, 0, 0], to: [8, 8, 4] },
      { name: "badge", from: [2, 2, -1], to: [6, 6, 4] }, // south face on the torso's south face
      { name: "halo", from: [2, 20, 0], to: [6, 21, 4] }, // touches nothing
    ],
  });
  const problems = Array.from(I.modelProblems());
  assert.ok(problems.some((p) => /FLICKER/.test(p) && /torso/.test(p) && /fix_z_fighting/.test(p)), problems.join("\n"));
  assert.ok(problems.some((p) => /FLOAT/.test(p) && /halo/.test(p)), problems.join("\n"));
  const res = I.coachAfter("screenshot_views", {}, { count: 1 });
  assert.equal(res.problems.length, problems.length);
  assert.match(res.next, /^FIX FIRST — the model is NOT fine yet/);
  // A clean model raises nothing.
  const clean = loadPlugin();
  clean.commands.add_cubes({ cubes: [{ name: "a", from: [0, 0, 0], to: [4, 4, 4] }, { name: "b", from: [1, 3.5, 1], to: [3, 6, 3] }] });
  assert.equal(clean.I.modelProblems().length, 0);
});

test("check_model holds back texture noise until there is a texture", () => {
  const { commands } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "a", from: [0, 0, 0], to: [4, 4, 4] }, { name: "b", from: [1, 3.5, 1], to: [3, 6, 3] }] });
  const res = commands.check_model({});
  assert.equal(res.textured, false);
  assert.equal(res.geometry_issues, 0);
  assert.equal(res.issue_count, 0, "untextured faces are not issues yet");
  assert.equal(res.issues.length, 0);
});

test("add_cubes answers a batch with one short line per cube", () => {
  const { commands } = loadPlugin();
  const res = commands.add_cubes({ cubes: row("bit", 3) });
  assert.deepEqual(Object.keys(plain(res.cubes[0])), ["name", "from", "to"]);
  assert.equal(res.total_cubes, 3);
  const verbose = loadPlugin().commands.add_cubes({ cubes: row("bit", 3), verbose: true });
  assert.ok(verbose.cubes[0].uuid, "verbose returns the full record");
});

// --- bevel ------------------------------------------------------------------

test("bevel_cubes turns a block into three pieces with the same extent and no flicker", () => {
  const { commands, I, Cube } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "torso", from: [-4, 10, -3], to: [4, 22, 3] }] });
  const res = commands.bevel_cubes({ cubes: ["torso"] });
  assert.equal(res.bevelled, 1);
  assert.equal(res.cubes_added, 2);
  assert.deepEqual(Cube.all.map((c) => c.name).sort(), ["torso", "torso_bevel_x", "torso_bevel_z"]);
  const b = res.blocks[0].amount;
  assert.ok(b >= 0.5 && b <= 2);
  const piece = (n) => Cube.all.find((c) => c.name === n);
  assert.deepEqual(plain([piece("torso").from, piece("torso").to]), [[-4 + b, 10, -3 + b], [4 - b, 22, 3 - b]], "the block keeps its full height");
  assert.deepEqual([piece("torso_bevel_x").from[0], piece("torso_bevel_x").to[0]], [-4, 4], "_bevel_x keeps the full width");
  assert.deepEqual([piece("torso_bevel_z").from[2], piece("torso_bevel_z").to[2]], [-3, 3], "_bevel_z keeps the full depth");
  for (let k = 0; k < 3; k++) {
    assert.equal(Math.min(...Cube.all.map((c) => c.from[k])), [-4, 10, -3][k]);
    assert.equal(Math.max(...Cube.all.map((c) => c.to[k])), [4, 22, 3][k]);
  }
  assert.equal(I.findZFighting({}).length, 0, "pieces of one block are not reported against each other");
  assert.equal(I.findHiddenCubes(10).length, 0, "no piece is buried in another");
  // Twice is a no-op, and a thin plate is left alone.
  assert.equal(commands.bevel_cubes({ cubes: ["torso"] }).bevelled, 0);
  commands.add_cubes({ cubes: [{ name: "plate", from: [10, 0, 0], to: [16, 6, 0.5] }] });
  const thin = commands.bevel_cubes({ cubes: ["plate"] });
  assert.equal(thin.bevelled, 0);
  assert.equal(thin.skipped[0].reason, "too thin to bevel");
});

test("bevel_cubes picks the big blocks on its own, and add_cubes takes bevel per cube", () => {
  const { commands, Cube } = loadPlugin();
  commands.add_cubes({
    cubes: [
      { name: "body", from: [-4, 8, -6], to: [4, 16, 6] },
      { name: "head", from: [-3, 14, -11], to: [3, 20, -6] },
      { name: "eye", from: [3, 17, -10], to: [3.5, 18, -9] },
    ],
  });
  const res = commands.bevel_cubes({});
  assert.deepEqual(plain(res.blocks.map((b) => b.cube).sort()), ["body", "head"]);
  const made = loadPlugin();
  const r = made.commands.add_cubes({ cubes: [{ name: "chest", center: [0, 10, 0], size: [8, 8, 6], bevel: true }, { name: "stud", center: [0, 10, -3.2], size: [1, 1, 0.6] }] });
  assert.equal(r.created, 4);
  assert.ok(made.Cube.all.some((c) => c.name === "chest_bevel_z"));
  assert.equal(Cube.all.length, 7);
});

test("bevel pieces do not count toward the cube budget, and a bone alone does not build a part", async () => {
  const { I, commands, startFresh } = loadPlugin();
  startFresh();
  commands.plan_model(WOLF);
  commands.add_group({ name: "tail", origin: [0, 8, 6] });
  assert.ok(I.planProgress().missing.includes("tail"), "an empty bone called tail is not a tail");
  commands.add_cubes({ cubes: [{ name: "body_rear", from: [-4, 8, 1], to: [4, 16, 8] }] });
  assert.ok(I.planProgress().missing.includes("ears"), "body_rear does not build the ears");
  commands.add_cubes({ cubes: [{ name: "body_chest", from: [-4, 8, -6], to: [4, 16, 0], bevel: true }] });
  const res = await I.dispatch("get_status", {});
  assert.match(res.progress, /^2 cubes \+ 2 bevel pieces \(minimum 90/);
  const audit = commands.audit_complexity();
  assert.equal(audit.issues.find((i) => i.issue === "below_cube_budget").cubes, 2);
});

test("attach on a bevelled block lands on the piece that owns that face", () => {
  const { commands, Cube } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "head", from: [-3, 10, -6], to: [3, 16, 0], bevel: 1 }] });
  commands.add_cubes({
    cubes: [
      { name: "muzzle", size: [3, 2, 2], attach: { to: "head", face: "front", at: [0, -0.5] } },
      { name: "cheek", size: [0.5, 2, 2], attach: { to: "head", face: "right", at: [0, 0] } },
      { name: "crest", size: [1, 1, 3], attach: { to: "head", face: "top", at: [0, 0] } },
    ],
  });
  const c = (n) => Cube.all.find((x) => x.name === n);
  assert.equal(c("muzzle").to[2], -6, "the muzzle sits on the block's true front (z = -6), not 1 unit inside it");
  assert.equal(c("cheek").from[0], 3, "the cheek sits on the block's true right side (x = 3)");
  assert.equal(c("crest").from[1], 16);
});

test("a bevelled block moves, resizes, mirrors and is deleted as one shape", () => {
  const { commands, Cube } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "torso", from: [2, 10, -3], to: [10, 22, 3], bevel: 1 }] });
  const extent = () => [0, 1, 2].map((i) => [Math.min(...Cube.all.map((c) => c.from[i])), Math.max(...Cube.all.map((c) => c.to[i]))]);
  const moved = commands.edit_element({ element: "torso", offset: [0, 2, 0] });
  assert.deepEqual(plain(moved.bevel_pieces).sort(), ["torso_bevel_x", "torso_bevel_z"]);
  assert.deepEqual(extent(), [[2, 10], [12, 24], [-3, 3]], "all three pieces moved");
  // from/to mean the whole block, and the cut depth is kept.
  commands.edit_element({ element: "torso", from: [2, 12, -4], to: [12, 24, 4] });
  assert.deepEqual(extent(), [[2, 12], [12, 24], [-4, 4]]);
  const piece = (n) => Cube.all.find((c) => c.name === n);
  assert.deepEqual(plain([piece("torso").from, piece("torso").to]), [[3, 12, -3], [11, 24, 3]]);
  assert.deepEqual(plain([piece("torso_bevel_x").from, piece("torso_bevel_x").to]), [[2, 13, -3], [12, 23, 3]]);
  commands.edit_element({ element: "torso", rotation: [0, 0, 10], new_name: "chest" });
  assert.deepEqual(Cube.all.map((c) => c.name).sort(), ["chest", "chest_bevel_x", "chest_bevel_z"]);
  assert.ok(Cube.all.every((c) => c.rotation[2] === 10));
  const twin = commands.mirror_element({ element: "chest" });
  assert.equal(twin.created, 3);
  assert.deepEqual(Cube.all.map((c) => c.name).sort(), ["chest", "chest_bevel_x", "chest_bevel_z", "chest_m", "chest_m_bevel_x", "chest_m_bevel_z"]);
  const gone = commands.delete_element({ element: "chest_m" });
  assert.deepEqual(plain(gone.also_deleted).sort(), ["chest_m_bevel_x", "chest_m_bevel_z"]);
  assert.equal(Cube.all.length, 3);
});

// --- generate_array {on} ----------------------------------------------------

test("generate_array {on} scatters elements over a face, each one touching it", () => {
  const { commands, Cube, I } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "back", from: [-4, 10, -8], to: [4, 14, 8] }] });
  const res = commands.generate_array({
    on: { cube: "back", face: "top" }, count: 10, element_size: [2, 1.2, 2],
    jitter: [0.4, 0.2, 0.4], rotation_range: { min: [-10, -20, -10], max: [10, 20, 10] }, name_prefix: "moss_tuft", seed: 3,
  });
  assert.equal(res.created, 10);
  assert.deepEqual(plain(res.on), { cube: "back", face: "up" });
  const tufts = Cube.all.filter((c) => /^moss_tuft_/.test(c.name));
  assert.equal(tufts.length, 10);
  for (const t of tufts) {
    assert.ok(t.from[1] < 14 && t.to[1] > 14, `${t.name} must straddle the surface (y = 14), got ${t.from[1]}..${t.to[1]}`);
    assert.ok(t.from[0] > -5.2 && t.to[0] < 5.2 && t.from[2] > -9.2 && t.to[2] < 9.2, `${t.name} left the face`);
  }
  assert.ok(res.layout[1] > res.layout[0], "more elements along the long side of a 8 x 16 face");
  assert.equal(I.modelProblems().length, 0, "nothing floats, nothing flickers");
  // Same seed, same layout.
  const again = loadPlugin();
  again.commands.add_cubes({ cubes: [{ name: "back", from: [-4, 10, -8], to: [4, 14, 8] }] });
  again.commands.generate_array({ on: { cube: "back", face: "top" }, count: 10, element_size: [2, 1.2, 2], jitter: [0.4, 0.2, 0.4], rotation_range: { min: [-10, -20, -10], max: [10, 20, 10] }, name_prefix: "moss_tuft", seed: 3 });
  assert.deepEqual(plain(again.Cube.all.map((c) => c.from)), plain(Cube.all.map((c) => c.from)));
});

test("generate_array {on} lays a row along the asked axis and drops buried elements", () => {
  const { commands, Cube } = loadPlugin();
  commands.add_cubes({ cubes: [{ name: "back", from: [-5, 10, -4], to: [5, 14, 4] }] });
  const acrossRes = commands.generate_array({ on: { cube: "back", face: "top" }, mode: "linear", count: 4, element_size: [0.6, 1.4, 1], name_prefix: "ridge" });
  assert.deepEqual(plain(acrossRes.layout), [4, 1], "a row follows the longer side by default (x here)");
  const spine = commands.generate_array({ on: { cube: "back", face: "top", along: "z" }, mode: "linear", count: 5, element_size: [0.6, 1.4, 1], name_prefix: "spine" });
  assert.deepEqual(plain(spine.layout), [1, 5]);
  const xs = new Set(Cube.all.filter((c) => /^spine_/.test(c.name)).map((c) => c.from[0]));
  assert.equal(xs.size, 1, "a spine row is one line down the middle");

  // A neck covers the middle of the front face: elements landing under it are not created.
  commands.add_cubes({ cubes: [{ name: "neck", from: [-2, 9, -8], to: [2, 15, -3] }] });
  const ruff = commands.generate_array({ on: { cube: "back", face: "front" }, counts: [5, 1], element_size: [1.2, 1.6, 0.8], name_prefix: "ruff" });
  assert.ok(ruff.dropped_buried >= 1, "the tufts under the neck are dropped");
  assert.match(ruff.dropped_note, /inside neck/);
  assert.equal(ruff.created + ruff.dropped_buried, 5);
  assert.throws(() => commands.generate_array({ on: { cube: "nope", face: "top" }, count: 3, element_size: [1, 1, 1] }), /on\.cube: cube "nope" not found/);
});

test("a model opened from disk gets its problems reported, but no workflow pushed on it", async () => {
  const { I, commands, sandbox } = loadPlugin();
  commands.add_cubes({ fix_z_fighting: false, cubes: [{ name: "torso", from: [0, 0, 0], to: [8, 8, 4] }, { name: "halo", from: [2, 20, 0], to: [6, 21, 4] }] });
  const built = await I.dispatch("add_cubes", { cubes: [{ name: "hat", from: [2, 8, 0], to: [6, 10, 4] }] });
  assert.equal(built.next, undefined, "no plan, not started here: nothing to steer");
  assert.equal(built.progress, undefined);
  const seen = I.coachAfter("screenshot_views", {}, { count: 1 });
  assert.match(seen.next, /^FIX FIRST/);
  assert.ok(seen.problems.some((p) => /halo/.test(p)));
  // A project that arrives textured is never sent back through pack_uv.
  const textured = loadPlugin();
  textured.commands.add_cubes({ cubes: [{ name: "a", from: [0, 0, 0], to: [4, 4, 4] }] });
  textured.sandbox.Texture.all.push({ name: "skin", width: 64, height: 64 });
  delete textured.sandbox.Project.mcp_flow;
  const f = textured.I.flowState();
  assert.ok(f.bake >= 0 && f.pack >= 0);
  assert.equal(sandbox.Project.mcp_plan, undefined);
});

// --- animal builds and paired chains ----------------------------------------

test("create_rig builds every animal build clean, with that animal's proportions", () => {
  const shape = {};
  for (const build of ["deer", "horse", "bovine", "feline", "bear", "boar", "lizard", "rodent"]) {
    const { commands, I, Cube } = loadPlugin();
    const res = commands.create_rig({ type: "quadruped", build, jaw: true });
    assert.equal(res.build, build);
    assert.equal(I.findZFighting({}).length, 0, `${build}: no faces share a plane`);
    assert.equal(I.findHiddenCubes(10).length, 0, `${build}: nothing is buried`);
    assert.equal(I.findFloatingParts().length, 0, `${build}: nothing floats`);
    assert.ok(Math.min(...Cube.all.map((c) => c.from[1])) >= -1e-6, `${build}: feet on the ground`);
    for (const name of ["head", "neck", "body_chest", "body_mid", "body_rear", "leg_upper_front_right", "leg_lower_back_left", "paw_front_left", "snout"]) {
      assert.ok(Cube.all.some((c) => c.name === name), `${build}: has the standard cube ${name}`);
    }
    assert.equal(res.rig.kind, "quadruped");
    const p = res.proportions;
    shape[build] = { legs: p.belly_height / p.head_top, neck: (p.head_top - p.back_height) / p.head_top };
  }
  assert.ok(shape.deer.legs > 0.42 && shape.bear.legs < shape.deer.legs - 0.05, "a deer stands on longer legs than a bear");
  assert.ok(shape.lizard.legs < shape.boar.legs + 0.05 && shape.lizard.legs < shape.feline.legs, "a lizard is the lowest");
  assert.ok(shape.deer.neck > 0.25 && shape.horse.neck > 0.25 && shape.boar.neck < 0.25, "deer and horses carry the head high above the back");
});

test("create_rig scales a build to the asked height, takes animal names and multipliers", () => {
  const { commands } = loadPlugin();
  const stag = commands.create_rig({ type: "quadruped", build: "Stag", height: 28 });
  assert.equal(stag.build, "deer");
  assert.ok(Math.abs(stag.proportions.head_top - 28) < 0.01, `head top is ${stag.proportions.head_top}`);
  const lanky = loadPlugin().commands.create_rig({ type: "quadruped", build: "deer", height: 28, leg_length: 1.4 });
  assert.ok(lanky.proportions.belly_height > stag.proportions.belly_height + 1, "leg_length raises the belly");
  // The classic template is untouched, under its own name and its aliases.
  const wolf = loadPlugin().commands.create_rig({ type: "quadruped", build: "wolf" });
  const plainRig = loadPlugin().commands.create_rig({ type: "quadruped" });
  assert.equal(wolf.build, "canine");
  assert.deepEqual(plain(wolf.bones), plain(plainRig.bones));
  assert.throws(() => loadPlugin().commands.create_rig({ type: "quadruped", build: "spaceship" }), /Unknown build "spaceship".*deer.*horse/s);
});

test("extrude_chain mirror builds the twin bent the other way, and says where each went", () => {
  const { commands, Cube, Group } = loadPlugin();
  const res = commands.extrude_chain({
    name: "horn", base_origin: [2, 20, -4], segments: 4, segment_length: 3, initial_size: [1.4, 1.4],
    taper: 0.6, curvature: [6, 0, -8], mirror: true, create_bones: false,
  });
  assert.equal(res.created, 4);
  assert.equal(res.created_total, 8);
  assert.equal(res.mirrored.name, "horn_left");
  assert.match(res.goes, /toward the model's RIGHT \(outward/);
  assert.match(res.mirrored.goes, /toward the model's LEFT \(outward/);
  assert.deepEqual(plain(res.mirrored.tip), [-res.tip[0], res.tip[1], res.tip[2]], "the tips are mirror images");
  assert.equal(Cube.all.filter((c) => /^horn_right\d_seg$/.test(c.name)).length, 4);
  assert.equal(Cube.all.filter((c) => /^horn_left\d_seg$/.test(c.name)).length, 4);
  // The wrong sign is called out in words.
  const inward = loadPlugin().commands.extrude_chain({ name: "horn", side: "right", base_origin: [2, 20, -4], segments: 4, segment_length: 3, curvature: [0, 0, 8], create_bones: false });
  assert.match(inward.goes, /INWARD, toward the centre line/);
  assert.throws(() => loadPlugin().commands.extrude_chain({ name: "horn", base_origin: [0, 20, 0], mirror: true }), /mirror:true needs base_origin off the centre line/);
  // With bones: the twin gets its own mirrored bone chain.
  const boned = loadPlugin();
  boned.commands.extrude_chain({ name: "tusk", base_origin: [2, 8, -6], segments: 3, curvature: [0, 0, -10], mirror: true });
  assert.deepEqual(boned.Group.all.map((g) => g.name).sort(), ["tusk_left1", "tusk_left2", "tusk_left3", "tusk_right1", "tusk_right2", "tusk_right3"]);
  assert.deepEqual(plain(boned.Group.all.find((g) => g.name === "tusk_left2").rotation), [0, 0, 10]);
  assert.equal(Group.all.length, 0);
});

test("extrude_chain branches grow two-piece tines off the chain", () => {
  const { commands, Cube, I } = loadPlugin();
  const res = commands.extrude_chain({
    name: "antler", side: "right", base_origin: [2, 20, -4], segments: 5, segment_length: 3, initial_size: [1.4, 1.4],
    taper: 0.6, curvature: [6, 0, -7], branches: { count: 3, length: 3.5, angle: 50 }, create_bones: false,
  });
  assert.equal(res.created, 5 + 6);
  assert.deepEqual(plain(res.branches), ["antler_right_tine1", "antler_right_tine1_tip", "antler_right_tine2", "antler_right_tine2_tip", "antler_right_tine3", "antler_right_tine3_tip"]);
  const tine = Cube.all.find((c) => c.name === "antler_right_tine1");
  const tip = Cube.all.find((c) => c.name === "antler_right_tine1_tip");
  assert.ok(tip.to[0] - tip.from[0] < tine.to[0] - tine.from[0], "the tip is thinner than the base of the tine");
  assert.ok(tine.rotation.some((v) => Math.abs(v) > 20), "a tine leans away from the chain");
  assert.equal(I.findFloatingParts().length, 0, "every tine touches the antler");
  // A bare number is the count; tines ride in the segment bones when there are bones.
  const boned = loadPlugin();
  const r2 = boned.commands.extrude_chain({ name: "vine", base_origin: [0, 0, 0], segments: 4, branches: 2 });
  assert.equal(r2.branches.length, 4);
  const spur = boned.Cube.all.find((c) => c.name === "vine_tine1");
  assert.match(spur.parent.name, /^vine\d$/);
});

// --- kind guessing for unplanned models ------------------------------------

test("an unplanned model is judged by what its names say it is", () => {
  const deer = loadPlugin();
  deer.commands.add_cubes({ cubes: ["torso", "head", "neck", "front_upper_left_leg", "tail", "hoof_front_left"].map((n, i) => ({ name: n, from: [i * 2, 0, 0], to: [i * 2 + 1, 1, 1] })) });
  assert.equal(deer.I.guessKind(), "creature", "a deer is not a prop because its bones are not called leg_*");
  assert.equal(deer.commands.audit_complexity().target, "creature");
  const sword = loadPlugin();
  sword.commands.add_cubes({ cubes: ["blade", "crossguard", "grip", "pommel"].map((n, i) => ({ name: n, from: [0, i * 2, 0], to: [1, i * 2 + 1, 1] })) });
  assert.equal(sword.I.guessKind(), "weapon");
  const crate = loadPlugin();
  crate.commands.add_cubes({ cubes: [{ name: "box", from: [0, 0, 0], to: [4, 4, 4] }] });
  assert.equal(crate.I.guessKind(), "prop");
});

test("audit_complexity uses the plan's budget and pushes past the minimum", () => {
  const { commands } = loadPlugin();
  commands.plan_model({ subject: "crate", kind: "prop", parts: ["box", "lid", "frame_trim", "corner_bracket", "hinge", "latch", "handle", "feet", "plank_band", "nail"] });
  commands.add_cubes({ cubes: row("plank", 32) });
  const res = commands.audit_complexity();
  assert.equal(res.target, "prop");
  assert.equal(res.budget.minimum, 30);
  assert.equal(res.budget.from_plan, true);
  const advice = res.recommendations.join(" ");
  assert.match(advice, /16 cube\(s\) short of the 48-cube target/);
  assert.match(advice, /Planned parts with nothing built yet/);
});
