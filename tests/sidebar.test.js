const { test } = require("node:test");
const assert = require("node:assert");
const {
  Sidebar,
  tileInitial,
  tileColour,
  tintOverBase,
  liftColour,
  clampWidth,
  resolveOffset,
  presenceClass,
  busyTiming,
  canSuspend,
  canEnd,
  armable,
  endIntent,
  derivePresenceState,
  buildTree,
  patchTab,
  openTabs,
  backgroundTabs,
  dotLive,
  mirrorContext,
  folderChain,
  listSections,
  navOrder,
  navAnchor,
  filterTabs,
  rankMatches,
  usesNow,
  USE_HALF_LIFE_MS,
  treeRows,
  rescanSummary,
  RowControls,
} = require("../assets/sidebar.js");

test("tileInitial: first alphanumeric, uppercased; bullet fallback", () => {
  assert.equal(tileInitial("grafana"), "G");
  assert.equal(tileInitial("  9to5"), "9");
  assert.equal(tileInitial("—"), "•");
  assert.equal(tileInitial(""), "•");
  assert.equal(tileInitial(null), "•");
});

test("tileColour: deterministic hsl(_, 45%, 45%) from the seed", () => {
  assert.equal(tileColour("api"), tileColour("api"));
  assert.match(tileColour("api"), /^hsl\(\d+, 45%, 45%\)$/);
  // distinct seeds usually differ (not a hard guarantee, but these do)
  assert.notEqual(tileColour("api"), tileColour("web"));
});

test("tintOverBase: opaque rgb; ratio 0 = base, ratio 1 = colour", () => {
  assert.equal(tintOverBase("#ffffff", 0, [21, 25, 30]), "rgb(21,25,30)");
  assert.equal(tintOverBase("#ffffff", 1, [21, 25, 30]), "rgb(255,255,255)");
  // halfway between base #15191e and #ffffff
  assert.equal(tintOverBase("#ffffff", 0.5, [21, 25, 30]), "rgb(138,140,143)");
});

test("liftColour: floors lightness, preserves hue, leaves bright colours alone", () => {
  const hsl = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    let h = 0;
    if (mx !== mn) {
      const d = mx - mn;
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h / 6) * 360;
    }
    return { h, l: (mx + mn) / 2 };
  };
  // A near-black navy is the case the whole helper exists for: it must come back at the floor,
  // still the same hue. Untouched, it is far too dark to tint a visible highlight out of.
  const navy = liftColour("#002b49", 0.42);
  assert.ok(Math.abs(hsl(navy).l - 0.42) < 0.01, `lightness floored, got ${hsl(navy).l}`);
  assert.ok(Math.abs(hsl(navy).h - hsl("#002b49").h) < 1, "hue preserved");
  // Already at or above the floor → returned verbatim (no round-trip drift through HSL).
  assert.equal(liftColour("#6b7280", 0.42), "#6b7280");
  assert.equal(liftColour("#ffffff", 0.42), "#ffffff");
  // Achromatic input stays achromatic — saturation is never raised (keeps the neutral fallback grey).
  const grey = liftColour("#000000", 0.5);
  assert.equal(grey.slice(1, 3), grey.slice(3, 5));
  assert.equal(grey.slice(3, 5), grey.slice(5, 7));
});

test("clampWidth: [min, min(max, fraction*window)]", () => {
  const cfg = { min: 120, max: 400, fraction: 0.4, windowWidth: 1500 };
  assert.equal(clampWidth(50, cfg), 120); // below min snaps up
  assert.equal(clampWidth(9999, cfg), 400); // above hard max snaps down
  assert.equal(clampWidth(300, { min: 120, max: 400, fraction: 0.4, windowWidth: 500 }), 200); // 40% of a narrow window
  // Falsy fraction skips the window-share cap (isolated-sidebar-webview consumers clamp backend-side):
  // windowWidth is ignored, so a drag isn't pinned to the floor by a tiny sidebar-view innerWidth.
  const isolated = { min: 160, max: 520, fraction: 0, windowWidth: 240 };
  assert.equal(clampWidth(300, isolated), 300); // honoured, not collapsed to min
  assert.equal(clampWidth(9999, isolated), 520); // still bounded by hard max
  assert.equal(clampWidth(50, isolated), 160); // still bounded by min
});

test("busyTiming: phase follows the clock, so a dot rebuilt later lands where the old one was", () => {
  assert.deepStrictEqual(busyTiming(0, false), { period: "900ms", delay: "0ms" });
  assert.deepStrictEqual(busyTiming(2000, false), { period: "900ms", delay: "-200ms" });
  // Two dots made a whole number of periods apart are at the same phase.
  assert.strictEqual(busyTiming(250, false).delay, busyTiming(250 + 900 * 7, false).delay);
  assert.deepStrictEqual(busyTiming(4000, true), { period: "3000ms", delay: "-1000ms" });
});

test("presenceClass: kill affordance when on + an ending action, start when off+startable+live", () => {
  const P = (state, caps, live) => presenceClass(state, caps, live);
  // session present → base on; kill when either ending action can run
  assert.equal(P("on", {}, true), "cc-presence on");
  assert.equal(P("on", { killable: true }, true), "cc-presence on kill");
  assert.equal(P("on", { suspendable: true }, true), "cc-presence on kill");
  // startable is irrelevant while on
  assert.equal(P("on", { startable: true }, true), "cc-presence on");
  // session absent → base off; start only when startable AND live (a shell to re-run cmd in)
  assert.equal(P("off", {}, true), "cc-presence off");
  assert.equal(P("off", { startable: true }, true), "cc-presence off start");
  assert.equal(P("off", { startable: true }, false), "cc-presence off"); // cold: no start
  assert.equal(P("off", { killable: true }, true), "cc-presence off"); // nothing to end while off
  assert.equal(P("off", { killable: true, startable: true }, true), "cc-presence off start");
});

test("armable: either ending action gives the row its confirm controls", () => {
  assert.equal(armable({ killable: true }), true);
  assert.equal(armable({ suspendable: true }), true);
  assert.equal(armable({ killable: true, suspendable: true }), true);
  assert.equal(armable({ killable: false, suspendable: false }), false);
  assert.equal(armable({}), false); // curator/lector send neither
});

test("canSuspend / canEnd: a ghost has nothing running to suspend, but ☠ discards it", () => {
  assert.equal(canSuspend({ suspendable: true, presence: "on" }), true);
  assert.equal(canSuspend({ suspendable: true, presence: "ghost" }), false);
  assert.equal(canEnd({ suspendable: true, presence: "ghost" }), false);
  assert.equal(canEnd({ killable: true, presence: "ghost" }), true);
  assert.equal(canEnd({ suspendable: true, presence: "on" }), true);
});

test("endIntent: suspend fires at once; destroy arms, then fires only on the armed row", () => {
  const both = { id: "a", killable: true, suspendable: true };
  assert.equal(endIntent(both, "suspend", null), "suspend");
  assert.equal(endIntent(both, "suspend", "a"), "suspend");
  assert.equal(endIntent(both, "destroy", null), "arm");
  assert.equal(endIntent(both, "destroy", "b"), "arm"); // another row armed → arm this one instead
  assert.equal(endIntent(both, "destroy", "a"), "destroy");
});

test("endIntent: an action the tab lacks arms the row to show why; neither → nothing", () => {
  assert.equal(endIntent({ id: "a", killable: true }, "suspend", null), "arm");
  assert.equal(endIntent({ id: "a", suspendable: true }, "destroy", null), "arm");
  assert.equal(endIntent({ id: "a", suspendable: true }, "destroy", "a"), null); // ☠ disabled
  assert.equal(endIntent({ id: "a" }, "suspend", null), null);
  assert.equal(endIntent({ id: "a" }, "destroy", null), null);
  assert.equal(endIntent(undefined, "destroy", null), null); // unknown id
});

test("endIntent: a ghost — ⏻ arms to show why it can't, ☠ discards on the second request", () => {
  const ghost = { id: "a", killable: true, suspendable: true, presence: "ghost" };
  assert.equal(endIntent(ghost, "suspend", null), "arm");
  assert.equal(endIntent(ghost, "destroy", null), "arm");
  assert.equal(endIntent(ghost, "destroy", "a"), "destroy");
  assert.equal(endIntent({ id: "a", suspendable: true, presence: "ghost" }, "destroy", null), null);
});

test("presenceClass: ghost is the third state — start when live, else ☠ to discard", () => {
  const P = (caps, live) => presenceClass("ghost", caps, live);
  // Cold: no live shell to type into, so a killable ghost's click arms ☠ (discard the offer).
  assert.equal(P({ killable: true }, false), "cc-presence ghost kill");
  assert.equal(P({ killable: true, startable: true }, false), "cc-presence ghost kill");
  // Live + startable: the click starts — typing `cmd` lets amux's picker offer the restore.
  assert.equal(P({ startable: true }, true), "cc-presence ghost start");
  assert.equal(P({ killable: true, startable: true }, true), "cc-presence ghost start");
  // Suspend alone can't end a ghost — nothing running.
  assert.equal(P({ suspendable: true }, false), "cc-presence ghost");
  assert.equal(P({ startable: true }, false), "cc-presence ghost");
});

test("derivePresenceState: reads state back from a dot's class list — regression guard for the " +
  "ghost-preservation repaint fix (a `contains(\"on\") ? \"on\" : \"off\"` derivation would " +
  "collapse a ghost dot to `off` on every load/unload repaint)", () => {
  assert.equal(derivePresenceState(["cc-presence", "on", "kill"]), "on");
  assert.equal(derivePresenceState(["cc-presence", "ghost", "start"]), "ghost");
  assert.equal(derivePresenceState(["cc-presence", "off"]), "off");
  assert.equal(derivePresenceState(["cc-presence", "off", "start"]), "off");
  // on and ghost never co-occur in practice, but on must win if they did (matches presenceClass's
  // own precedence — `on` is checked before `ghost`).
  assert.equal(derivePresenceState(["cc-presence", "on", "ghost"]), "on");
});

test("buildTree compresses single-child chains", () => {
  const rows = [
    { id: "/d/gh/lockyc/warden", treePath: ["gh", "lockyc"] },
    { id: "/d/gh/lockyc/curator", treePath: ["gh", "lockyc"] },
    { id: "/d/solo", treePath: [] },
  ];
  const tree = buildTree(rows);
  // top level: one compressed folder "gh/lockyc" (single-child chain) + one loose leaf
  assert.equal(tree.folders.length, 1);
  assert.equal(tree.folders[0].label, "gh/lockyc");
  assert.equal(tree.folders[0].rows.length, 2);
  assert.equal(tree.rows.length, 1);
  assert.equal(tree.rows[0].id, "/d/solo");
});

test("buildTree keeps sibling branches uncompressed", () => {
  const rows = [
    { id: "/d/gh/lockyc/warden", treePath: ["gh", "lockyc"] },
    { id: "/d/gh/other/thing", treePath: ["gh", "other"] },
    { id: "/d/loose", treePath: [] }, // a root-level row stops "gh" itself from being absorbed
  ];
  const tree = buildTree(rows);
  // "gh" has two children (lockyc, other) → not compressed away, stays its own folder
  assert.equal(tree.folders.length, 1);
  assert.equal(tree.folders[0].label, "gh");
  assert.equal(tree.folders[0].folders.length, 2);
  const labels = tree.folders[0].folders.map((f) => f.label).sort();
  assert.deepEqual(labels, ["lockyc", "other"]);
  assert.equal(tree.folders[0].rows.length, 0);
  assert.equal(tree.rows.length, 1);
  assert.equal(tree.rows[0].id, "/d/loose");
});

test("buildTree: a loose row with an empty treePath sits at the top level", () => {
  const rows = [{ id: "/d/solo-a", treePath: [] }, { id: "/d/solo-b", treePath: [] }];
  const tree = buildTree(rows);
  assert.equal(tree.folders.length, 0);
  assert.equal(tree.rows.length, 2);
  assert.deepEqual(tree.rows.map((r) => r.id), ["/d/solo-a", "/d/solo-b"]);
});

test("buildTree: no rows → empty folders and rows", () => {
  const tree = buildTree([]);
  assert.equal(tree.folders.length, 0);
  assert.equal(tree.rows.length, 0);
});

test("buildTree: a single branch from the root is not absorbed away", () => {
  // Every row shares the same treePath and there are no loose root rows — the
  // root itself must not be compressed, or the top-level folder's label is lost.
  const rows = [
    { id: "warden", treePath: ["github.com", "lockyc"] },
    { id: "curator", treePath: ["github.com", "lockyc"] },
  ];
  const tree = buildTree(rows);
  assert.equal(tree.folders.length, 1);
  assert.equal(tree.folders[0].label, "github.com/lockyc");
  assert.equal(tree.folders[0].rows.length, 2);
  assert.equal(tree.rows.length, 0);
});

test("buildTree: a single top-level folder with one segment is kept as a folder", () => {
  const rows = [{ id: "only", treePath: ["a"] }];
  const tree = buildTree(rows);
  assert.equal(tree.folders.length, 1);
  assert.equal(tree.folders[0].label, "a");
  assert.equal(tree.folders[0].rows.length, 1);
});

test("resolveOffset: cycles among ids with wraparound; null when empty", () => {
  const ids = ["a", "b", "c"];
  assert.equal(resolveOffset(ids, "a", 1), "b");
  assert.equal(resolveOffset(ids, "c", 1), "a");
  assert.equal(resolveOffset(ids, "b", -1), "a");
  assert.equal(resolveOffset(ids, "a", -1), "c");
  assert.equal(resolveOffset([], null, 1), null);
  // unknown active steps in from the end opposite the direction of travel
  assert.equal(resolveOffset(ids, "zzz", 1), "a");
  assert.equal(resolveOffset(ids, "zzz", -1), "c");
});

test("patchTab: a targeted setter's signal lands on the stored tab, so a re-render keeps it", () => {
  const tabs = [
    { id: "/d/a", presence: "off", attention: null, live: false },
    { id: "/d/b", presence: "off", attention: null, live: false },
  ];
  assert.equal(patchTab(tabs, "/d/a", { presence: "on" }), true);
  assert.equal(tabs[0].presence, "on");
  assert.equal(tabs[1].presence, "off", "siblings are untouched");
  // A tree section repaints itself from these records on every folder toggle, so the record —
  // not the painted DOM — is what survives. Clearing writes null rather than deleting the key.
  assert.equal(patchTab(tabs, "/d/a", { presence: null }), true);
  assert.equal(tabs[0].presence, null);
  assert.equal(patchTab(tabs, "/d/b", { attention: 3, live: true }), true);
  assert.equal(tabs[1].attention, 3);
  assert.equal(tabs[1].live, true);
});

test("patchTab: unknown id or missing list is a no-op, not a throw", () => {
  const tabs = [{ id: "/d/a", presence: "off" }];
  assert.equal(patchTab(tabs, "/d/nope", { presence: "on" }), false);
  assert.equal(tabs[0].presence, "off");
  assert.equal(patchTab(undefined, "/d/a", { presence: "on" }), false);
});

test("openTabs: membership is `live || detached`, in the DTO's own order", () => {
  const tabs = [
    { id: "/a", live: false },
    { id: "/b", live: true },
    // Detached counts: the tab IS open, just in its own popped-out window. `live` reports only a
    // LOCAL surface, so a detached tab is routinely `live: false`.
    { id: "/c", live: false, detached: true },
    { id: "/d", live: true, detached: true },
    // `presence` is a session probe, not openness — a cold tab with a live amux session is NOT open.
    { id: "/e", live: false, presence: "on" },
  ];
  assert.deepEqual(openTabs(tabs).map((t) => t.id), ["/b", "/c", "/d"]);
});

test("openTabs: empty or missing list is an empty section, not a throw", () => {
  assert.deepEqual(openTabs([]), []);
  assert.deepEqual(openTabs(undefined), []);
  assert.deepEqual(openTabs([{ id: "/a" }, { id: "/b", live: false }]), []);
});

test("mirrorContext: tree row → parent folder; grouped → group; loose → null", () => {
  // treePath excludes the project's own dir, so its last segment is the parent folder.
  assert.equal(mirrorContext({ tree: true, group: "Developer", treePath: ["github.com", "acme"] }), "acme");
  // A project directly under a root has no folders — the root's name is where it lives.
  assert.equal(mirrorContext({ tree: true, group: "Developer", treePath: [] }), "Developer");
  // A curated group: same-titled tabs in different groups come apart.
  assert.equal(mirrorContext({ tree: false, group: "backend", treePath: [] }), "backend");
  // treePath is only meaningful on a tree row.
  assert.equal(mirrorContext({ tree: false, group: "tools", treePath: ["x"] }), "tools");
  assert.equal(mirrorContext({ tree: false, group: null }), null);
  assert.equal(mirrorContext({ group: "" }), null);
});

test("folderChain: compressed folder labels down to a tab's folder", () => {
  const rows = [
    { id: "top", treePath: [] },
    { id: "deep", treePath: ["gh", "lockyc"] },
    { id: "a", treePath: ["gl", "x"] },
    { id: "b", treePath: ["gl", "y"] },
  ];
  assert.deepEqual(folderChain(rows, "top"), []);
  assert.deepEqual(folderChain(rows, "deep"), ["gh/lockyc"]); // single-child chain compressed
  assert.deepEqual(folderChain(rows, "b"), ["gl", "y"]);
  assert.equal(folderChain(rows, "missing"), null);
});

test("listSections: flat runs split on group change or a tree row; a tree run takes its whole group", () => {
  const tabs = [
    { id: "loose" },
    { id: "loose-tree", tree: true }, // ungrouped: never a tree section
    { id: "a1", group: "A" },
    { id: "a2", group: "A" },
    { id: "d1", group: "Dev", tree: true, treePath: [] },
    { id: "d2", group: "Dev" }, // non-tree row inside a tree run stays in it
    { id: "b1", group: "B" },
    { id: "b2", group: "B", tree: true },
    { id: "a3", group: "A" },
  ];
  const shape = listSections(tabs).map((s) => [s.group, s.tree, s.rows.map((r) => r.id)]);
  assert.deepEqual(shape, [
    [null, false, ["loose", "loose-tree"]],
    ["A", false, ["a1", "a2"]],
    ["Dev", true, ["d1", "d2"]],
    ["B", false, ["b1"]],
    ["B", true, ["b2"]],
    ["A", false, ["a3"]],
  ]);
  assert.deepEqual(listSections([]), []);
});

test("listSections: a declared tree with no rows still gets its empty section, after the rest", () => {
  const tabs = [{ id: "d1", group: "Dev", tree: true }];
  const shape = listSections(tabs, ["Dev", "Empty"]).map((s) => [s.group, s.tree, s.rows.length]);
  assert.deepEqual(shape, [["Dev", true, 1], ["Empty", true, 0]]);
});

test("navOrder walks the main list's paint order with every tree folder expanded", () => {
  const tabs = [
    { id: "loose" },
    { id: "a1", group: "A" },
    { id: "deep", group: "Dev", tree: true, treePath: ["gh", "lockyc"] },
    { id: "top", group: "Dev", tree: true, treePath: [] },
    { id: "other", group: "Dev", tree: true, treePath: ["gl"] },
    { id: "b1", group: "B" },
  ];
  // a tree section paints a node's rows before its folders, folders in first-seen order
  assert.deepEqual(navOrder(tabs), ["loose", "a1", "top", "deep", "other", "b1"]);
  assert.deepEqual(navOrder([]), []);
});

test("filterTabs: empty query keeps every tab, same array", () => {
  const tabs = [{ id: "a", title: "api" }];
  assert.equal(filterTabs(tabs, ""), tabs);
  assert.equal(filterTabs(tabs, "   "), tabs);
  assert.equal(filterTabs(tabs, null), tabs);
});

test("filterTabs: case-insensitive over title, tree path and group; every term must match", () => {
  const tabs = [
    { id: "web", title: "website", group: "Dev", tree: true, treePath: ["club"] },
    { id: "api", title: "API", group: "Backend" },
    { id: "loose", title: "notes" },
    // treePath is only meaningful on a tree row
    { id: "flat", title: "flat", group: "tools", treePath: ["club"] },
  ];
  const ids = (q) => filterTabs(tabs, q).map((t) => t.id);
  assert.deepEqual(ids("api"), ["api"]);
  assert.deepEqual(ids("CLUB"), ["web"]);
  assert.deepEqual(ids("backend"), ["api"]);
  assert.deepEqual(ids("clu web"), ["web"]);
  assert.deepEqual(ids("clu api"), []);
  assert.deepEqual(ids("zzz"), []);
});

// `update()` against a stub instance: no DOM, just the fields `update` touches, with `_paintList`
// recording which tab it painted as active.
function stubSidebar(active) {
  globalThis.document = { documentElement: { setAttribute() {} } };
  const style = { setProperty() {} };
  const sb = Object.create(Sidebar.prototype);
  Object.assign(sb, {
    active,
    cb: {},
    nameEl: {},
    banner: { style: {} },
    root: { style },
    titlebarEl: null,
    painted: [],
    _rescans: new Map(),
    controls: { disarm() {} },
    _setDrag() {},
    _paintList() {
      this.painted.push(this.active);
    },
    _paint() {},
  });
  return sb;
}

test("update: the list paints with the DTO's active, not the outgoing one", () => {
  // The app unloaded the active tab `a` and promoted `b`. Painting with `a` still active would
  // re-light `a`'s dot (the active row is always painted live) though the DTO says it's cold.
  const sb = stubSidebar("a");
  sb.update({ active: "b", tabs: [{ id: "a", live: false }, { id: "b", live: true }] });
  assert.deepEqual(sb.painted, ["b"]);
});

test("update: component-owned selection falls back before painting, then fires onSelect", () => {
  const sb = stubSidebar("gone");
  const selected = [];
  sb.cb.onSelect = (id) => selected.push(id);
  sb.update({ tabs: [{ id: "x", live: false }] });
  assert.deepEqual(sb.painted, ["x"]);
  assert.deepEqual(selected, ["x"]);
});

test("update: nothing selected yet falls back to the first tab", () => {
  const sb = stubSidebar(undefined);
  const selected = [];
  sb.cb.onSelect = (id) => selected.push(id);
  sb.update({ tabs: [] });
  sb.update({ tabs: [{ id: "x", live: false }] });
  assert.deepEqual(selected, ["x"]);
});

test("update: a selection the app cleared stays clear", () => {
  // The app unloaded the last live tab and blanked the selection (`setActive(null)`); the next
  // snapshot must not open the first tab again.
  const sb = stubSidebar("a");
  const selected = [];
  sb.cb.onSelect = (id) => selected.push(id);
  sb.setActive(null);
  sb.update({ tabs: [{ id: "a", live: false }, { id: "b", live: false }] });
  assert.deepEqual(sb.painted, [null]);
  assert.deepEqual(selected, []);
});

test("treeRows: one group's tree rows, id → title", () => {
  const tabs = [
    { id: "a", title: "A", group: "dev", tree: true },
    { id: "b", title: "B", group: "dev" },
    { id: "c", title: "C", group: "other", tree: true },
  ];
  assert.deepEqual([...treeRows(tabs, "dev")], [["a", "A"]]);
});

test("rescanSummary: counts and names what a rescan added and removed", () => {
  const before = new Map([["a", "A"], ["b", "B"]]);
  assert.deepEqual(rescanSummary(before, new Map(before)), { text: "No changes", tip: "" });
  assert.deepEqual(rescanSummary(before, new Map([["a", "A"], ["c", "C"], ["d", "D"]])), {
    text: "+2 −1",
    tip: "Added: C, D\nRemoved: B",
  });
  assert.deepEqual(rescanSummary(before, new Map([["a", "A"], ["b", "B"], ["c", "C"]])), {
    text: "+1",
    tip: "Added: C",
  });
});

test("update: keeps the main list's scroll position across a repaint", () => {
  const sb = stubSidebar("a");
  sb.mainEl = { scrollTop: 420 };
  sb.openEl = { scrollTop: 30 };
  sb._paintList = function () {
    this.mainEl = { scrollTop: 0 };
    this.openEl = { scrollTop: 0 };
  };
  sb.update({ tabs: [{ id: "a", live: true }] });
  assert.equal(sb.mainEl.scrollTop, 420);
  assert.equal(sb.openEl.scrollTop, 30);
});

// ── headed, collapsible groups + row context menu (opt-in: `head`/`collapsed`/`groupName`,
// `onToggleGroup`/`onContextMenu`). These mount the real component on the fake DOM in ./dom.js.

const { installDom, installStorage, fire, serialize, FakeNode } = require("./dom.js");

const row = (id, title, group, extra = {}) => ({
  id, title, group, live: false, attention: null, presence: null,
  killable: false, suspendable: false, startable: false, warn: false, ...extra,
});

// flotilla's shape: the group's id is its head tab's id, and `groupName` carries the head's title.
const fleet = () => [
  row("loose", "scratch", null),
  row("h1", "Fleet", "h1", { head: true, groupName: "Fleet" }),
  row("m1", "alpha", "h1", { groupName: "Fleet" }),
  row("m2", "beta", "h1", { groupName: "Fleet" }),
  row("other", "solo", null),
];

function mountFleet(cb = {}, dto = {}) {
  const root = installDom();
  const sb = new Sidebar(root, cb, {});
  sb.update({ title: "w", colour: null, density: "comfortable", active: "loose", tabs: fleet(), ...dto });
  return sb;
}
const mainIds = (sb) => sb.mainEl.querySelectorAll(".cc-tab").map((r) => r.dataset.id);
const rowOf = (sb, id) => sb.mainEl.querySelector('.cc-tab[data-id="' + id + '"]');

test("head_row_replaces_group_header", () => {
  const selected = [];
  const sb = mountFleet({ onSelect: (id) => selected.push(id), onToggleGroup() {} });
  installStorage(); // the Open section reads its persisted collapse state
  sb.update({ title: "w", active: "loose", openSection: true, tabs: fleet().map((t) => (t.id === "h1" ? { ...t, live: true } : t)) });
  // No text header for the headed group — the head row stands in its place, a full tab row.
  assert.equal(sb.mainEl.querySelectorAll(".cc-group").length, 0);
  assert.deepEqual(mainIds(sb), ["loose", "h1", "m1", "m2", "other"]);
  const head = rowOf(sb, "h1");
  assert.ok(head.classList.contains("cc-head"));
  assert.ok(head.querySelector(".cc-disclosure"), "a head with members leads with its disclosure arrow");
  assert.ok(head.querySelector(".cc-icon") && head.querySelector(".cc-dot"), "tile and dots like any row");
  assert.ok(rowOf(sb, "m1").classList.contains("cc-member"));
  // Clicking the row (not the arrow) selects the head tab, like any other row.
  fire(head.querySelector(".cc-title"), "click");
  assert.deepEqual(selected, ["h1"]);
  // Its mirror in the pinned "Open" section is a plain row: no arrow, and no context naming itself.
  const mirror = sb.openEl.querySelector('.cc-tab[data-id="h1"]');
  assert.ok(mirror && !mirror.querySelector(".cc-disclosure") && !mirror.querySelector(".cc-context"));
});

test("open_section_nests_open_members_under_their_head", () => {
  const toggled = [];
  const sb = mountFleet({ onToggleGroup: (g, c) => toggled.push([g, c]) });
  installStorage();
  // m2 is open but its head is not: the head still leads, so only heads and loose rows sit at the root.
  const live = (ids) => fleet().map((t) => (ids.includes(t.id) ? { ...t, live: true } : t));
  sb.update({ title: "w", active: "loose", openSection: true, tabs: live(["m2", "other"]) });
  const mirrors = () => sb.openEl.querySelectorAll(".cc-tab[data-mirror]");
  assert.deepEqual(mirrors().map((r) => r.dataset.id), ["h1", "m2", "other"]);
  const [head, member] = mirrors();
  assert.ok(head.classList.contains("cc-head") && head.querySelector(".cc-disclosure"));
  assert.ok(member.classList.contains("cc-member"));
  assert.ok(!member.querySelector(".cc-context"), "nested under its head, it needs no group label");
  fire(head.querySelector(".cc-disclosure"), "click");
  assert.deepEqual(toggled, [["h1", true]], "the mirror head toggles the same group state");
  // The app's `collapsed` hides the members in the section as it does in the main list.
  sb.update({ title: "w", active: "loose", openSection: true, collapsed: ["h1"], tabs: live(["m2", "other"]) });
  assert.deepEqual(mirrors().map((r) => r.dataset.id), ["h1", "other"]);
});

test("pinned_rows_sit_above_the_open_section_and_only_there", () => {
  const sb = mountFleet({ onToggleGroup() {} });
  installStorage();
  const tabs = [row("all", "All Agents", null, { pinned: true, live: true }), ...fleet().map((t) => (t.id === "m2" ? { ...t, live: true } : t))];
  sb.update({ title: "w", active: "loose", openSection: true, tabs });
  const kids = sb.list.children;
  assert.ok(kids.indexOf(sb.pinnedEl) < kids.indexOf(sb.openEl), "the pinned rows lead the Open section");
  assert.deepEqual(sb.pinnedEl.querySelectorAll(".cc-tab").map((r) => r.dataset.id), ["all"]);
  assert.ok(!sb.pinnedEl.querySelector("[data-mirror]"), "a real row, not a mirror");
  const mirrored = sb.openEl.querySelectorAll(".cc-tab[data-mirror]").map((r) => r.dataset.id);
  assert.deepEqual(mirrored, ["h1", "m2"], "Open mirrors the rest, never the pinned row");
  assert.ok(!mainIds(sb).includes("all"), "nor does the main list repeat it");
  // A search ranks it with the rest.
  sb.query = "agents";
  sb._paintList();
  assert.equal(sb.pinnedEl.querySelectorAll(".cc-tab").length, 0);
  assert.deepEqual(mainIds(sb), ["all"]);
});

test("icon_replaces_the_letter_tile", () => {
  const sb = mountFleet({ onPopOut() {} }, { tabs: [row("a", "Budget", null, { icon: "icons/sheet.svg" }), row("b", "Notes", null)] });
  const tile = rowOf(sb, "a").querySelector(".cc-icon");
  assert.ok(tile.classList.contains("cc-icon-image"));
  assert.equal(tile.querySelector("img").getAttribute("src"), "icons/sheet.svg");
  assert.equal(tile.textContent, "", "no initial behind the image");
  assert.ok(tile.querySelector(".cc-icon-pop"), "the pop-out overlay still sits on the tile");
  // A row without `icon` keeps the initial-and-colour tile.
  const plain = rowOf(sb, "b").querySelector(".cc-icon");
  assert.ok(!plain.classList.contains("cc-icon-image") && !plain.querySelector("img"));
  assert.equal(plain.textContent, "N");
});

test("remove_button_only_with_onRemove_and_fires_without_selecting", () => {
  assert.equal(rowOf(mountFleet(), "m1").querySelector(".cc-remove"), null, "absent without onRemove");
  const removed = [], selected = [];
  const sb = mountFleet({ onRemove: (id) => removed.push(id), onSelect: (id) => selected.push(id) });
  const rm = rowOf(sb, "m1").querySelector(".cc-remove");
  assert.ok(rm, "every row carries the button, cold ones included");
  const kids = rowOf(sb, "m1").children;
  assert.ok(kids[kids.length - 1].classList.contains("cc-dot"), "unload stays rightmost");
  assert.ok(kids[kids.length - 2] === rm, "the bin sits just left of it");
  fire(rm, "click");
  assert.deepEqual(removed, ["m1"]);
  assert.deepEqual(selected, [], "the click stays off the row");
});

test("setAttention / setPresence keep the slot order on a row with a bin", () => {
  const sb = mountFleet({ onRemove() {} });
  sb.setPresence("m1", "on");
  sb.setAttention("m1", true);
  const slots = ["cc-attention", "cc-presence", "cc-remove", "cc-dot"];
  const order = [...rowOf(sb, "m1").children]
    .map((c) => slots.find((k) => c.classList.contains(k)))
    .filter(Boolean);
  assert.deepEqual(order, slots);
});

test("unload_group_button_on_heads_only_enabled_while_the_group_has_a_loaded_tab", () => {
  assert.equal(rowOf(mountFleet(), "h1").querySelector(".cc-unload-group"), null, "absent without onUnloadGroup");
  const unloaded = [], selected = [];
  const cb = { onUnloadGroup: (g) => unloaded.push(g), onSelect: (id) => selected.push(id), onRemove() {} };
  const sb = mountFleet(cb);
  assert.equal(rowOf(sb, "m1").querySelector(".cc-unload-group"), null, "members carry none");
  const btn = () => rowOf(sb, "h1").querySelector(".cc-unload-group");
  const kids = rowOf(sb, "h1").children;
  assert.ok(kids[kids.length - 3] === btn(), "left of the bin, which stays beside the dot");
  assert.ok(btn().hasAttribute("disabled"), "nothing in the group is loaded");
  assert.equal(btn().title, "Unload group — nothing loaded");
  // A loaded member enables it on the head.
  const live = (ids, extra = {}) => fleet().map((t) => (ids.includes(t.id) ? { ...t, live: true, ...extra } : t));
  sb.update({ title: "w", active: "loose", tabs: live(["m2"]) });
  assert.ok(!btn().hasAttribute("disabled"));
  fire(btn(), "click");
  assert.deepEqual(unloaded, ["h1"]);
  assert.deepEqual(selected, [], "the click stays off the row");
  // The active tab always has a surface; a popped-out one does not count.
  sb.update({ title: "w", active: "m1", tabs: fleet() });
  assert.ok(!btn().hasAttribute("disabled"), "the active member counts as loaded");
  sb.update({ title: "w", active: "loose", tabs: live(["m1"], { detached: true }) });
  assert.ok(btn().hasAttribute("disabled"), "a popped-out member's window keeps it");
  // A targeted setLive repaints it.
  sb.setLive("m2", true);
  assert.ok(!btn().hasAttribute("disabled"));
});

test("confirm_remove_opens_in_place_and_only_its_remove_fires", () => {
  const removed = [];
  const selected = [];
  const why = "Closes this group and its 2 documents.";
  const tabs = fleet().map((t) => (t.id === "h1" ? { ...t, confirmRemove: why } : t));
  const sb = mountFleet({ onRemove: (id) => removed.push(id), onSelect: (id) => selected.push(id) }, { tabs });
  const rm = () => rowOf(sb, "h1").querySelector(".cc-remove");
  const box = () => rowOf(sb, "h1").querySelector(".cc-remove-confirm");
  fire(rm(), "click");
  assert.deepEqual(removed, [], "the bin only opens the confirm");
  assert.equal(box().querySelector(".cc-remove-why").textContent, why);
  sb.update({ title: "w", active: "loose", tabs });
  assert.ok(box(), "a repaint keeps it open");
  // The bin again, and Keep, close it without removing.
  fire(rm(), "click");
  assert.equal(box(), null);
  fire(rm(), "click");
  fire(box().querySelector(".cc-remove-keep"), "click");
  assert.equal(box(), null);
  assert.deepEqual(removed, []);
  // Remove fires and closes it, and the click stays off the row.
  fire(rm(), "click");
  fire(box().querySelector(".cc-remove-go"), "click");
  assert.deepEqual(removed, ["h1"]);
  assert.equal(box(), null);
  assert.deepEqual(selected, []);
  // Opening one, then removing another, closes the first.
  fire(rm(), "click");
  fire(rowOf(sb, "m1").querySelector(".cc-remove"), "click");
  assert.deepEqual(removed, ["h1", "m1"], "an unconfirmed row still fires at once");
  assert.equal(box(), null);
});

test("collapsed_group_hides_members_not_head", () => {
  const sb = mountFleet({ onToggleGroup() {} }, { collapsed: ["h1"] });
  assert.deepEqual(mainIds(sb), ["loose", "h1", "other"]);
  const head = rowOf(sb, "h1");
  assert.ok(head.hasAttribute("data-collapsed"));
  assert.equal(head.querySelector(".cc-disclosure").getAttribute("aria-expanded"), "false");
  // `collapsed` naming a group with no head hides nothing — there is no arrow to bring it back.
  const flat = mountFleet({}, { tabs: [row("a", "a", "G"), row("b", "b", "G")], collapsed: ["G"] });
  assert.deepEqual(mainIds(flat), ["a", "b"]);
});

test("toggle_fires_onToggleGroup_without_repainting_state_itself", () => {
  const toggles = [];
  const selected = [];
  const cb = { onSelect: (id) => selected.push(id), onToggleGroup: (g, c) => toggles.push([g, c]) };
  const sb = mountFleet(cb);
  // `localStorage` is undefined under the fake DOM, so a toggle that persisted anything would throw.
  fire(rowOf(sb, "h1").querySelector(".cc-disclosure"), "click");
  assert.deepEqual(toggles, [["h1", true]]);
  assert.deepEqual(selected, [], "the arrow toggles; it does not select the head");
  assert.deepEqual(mainIds(sb), ["loose", "h1", "m1", "m2", "other"], "no optimistic repaint");
  // The app answers with a DTO update, and that is authoritative.
  sb.update({ title: "w", active: "loose", tabs: fleet(), collapsed: ["h1"] });
  assert.deepEqual(mainIds(sb), ["loose", "h1", "other"]);
  fire(rowOf(sb, "h1").querySelector(".cc-disclosure"), "click");
  assert.deepEqual(toggles, [["h1", true], ["h1", false]]);
  // Without the callback the arrow still shows the state, disabled.
  const bare = mountFleet({}, { collapsed: ["h1"] });
  assert.ok(rowOf(bare, "h1").querySelector(".cc-disclosure").hasAttribute("disabled"));
});

test("search_reveals_collapsed_members", () => {
  const dto = { collapsed: ["h1"] };
  const sb = mountFleet({ onToggleGroup() {} }, dto);
  const search = (q) => {
    sb.searchInput.value = q;
    fire(sb.searchInput, "input");
    return mainIds(sb);
  };
  assert.deepEqual(search("beta"), ["m2"]);
  // The member's row names the group by `groupName`, never by the head id in `group`.
  assert.equal(rowOf(sb, "m2").querySelector(".cc-context").textContent, "Fleet");
  // `groupName` is what a group matches; the head id carried in `group` is not searchable.
  assert.deepEqual(search("fleet"), ["h1", "m1", "m2"]);
  assert.ok(!rowOf(sb, "h1").querySelector(".cc-disclosure"), "a match is a plain row, with nothing to toggle");
  assert.deepEqual(search("h1"), []);
  assert.deepEqual(dto.collapsed, ["h1"]);
  assert.deepEqual(search(""), ["loose", "h1", "other"], "clearing the search restores the collapse");
  // Absent `groupName` → `group` matches, as before.
  assert.deepEqual(filterTabs([row("x", "x", "Backend")], "backend").map((t) => t.id), ["x"]);
});

test("navOrder_skips_collapsed_members", () => {
  assert.deepEqual(navOrder(fleet()), ["loose", "h1", "m1", "m2", "other"]);
  assert.deepEqual(navOrder(fleet(), ["h1"]), ["loose", "h1", "other"]);
  const selected = [];
  const sb = mountFleet({ onSelect: (id) => selected.push(id) }, { collapsed: ["h1"], active: "h1" });
  sb.selectByOffset(1);
  assert.deepEqual(selected, ["other"]);
});

test("contextmenu_fires_with_id", () => {
  const menus = [];
  const sb = mountFleet({ onContextMenu: (id, at) => menus.push([id, at]) });
  const ev = fire(rowOf(sb, "m1").querySelector(".cc-title"), "contextmenu", { clientX: 12, clientY: 34 });
  assert.deepEqual(menus, [["m1", { x: 12, y: 34 }]]);
  assert.ok(ev.defaultPrevented, "the app's menu replaces the webview's");
  fire(rowOf(sb, "h1"), "contextmenu", { clientX: 1, clientY: 2 });
  assert.deepEqual(menus[1], ["h1", { x: 1, y: 2 }]);
  // Without the callback, a right-click is left alone.
  const bare = mountFleet();
  assert.equal(fire(rowOf(bare, "m1"), "contextmenu").defaultPrevented, false);
});

test("dto_without_head_renders_unchanged", () => {
  // A curator-shaped DTO: app-owned `active`, loose + grouped rows, attention counts, no presence,
  // no head/collapsed/groupName, no new callbacks. The markup is pinned verbatim from before the
  // headed-group change.
  const root = installDom();
  const sb = new Sidebar(root, { onSelect() {} }, {});
  sb.update({
    title: "work", colour: "#1a9e8f", density: "compact", active: "b",
    tabs: [
      row("a", "Inbox", null, { live: true, attention: 3 }),
      row("b", "Calendar", "Google", { live: true }),
      row("c", "Drive", "Google", { attention: true, warn: true }),
      row("d", "Grafana", "Ops"),
    ],
  });
  const expected =
    '<div data-tauri-drag-region="" id="cc-tab-list"><div class="cc-open" data-tauri-drag-region=""></div><div class="cc-main" data-tauri-drag-region="">' +
    '<div class="cc-tab" data-id="a"><span class="cc-icon" style="background:hsl(302, 45%, 45%)">I</span><span class="cc-title">Inbox</span><span class="cc-attention cc-count">3</span><span class="cc-dot live"></span></div>' +
    '<div class="cc-group" data-tauri-drag-region="" style="background:rgb(22,41,44)">Google</div>' +
    '<div class="cc-tab active" data-id="b"><span class="cc-icon" style="background:hsl(150, 45%, 45%)">C</span><span class="cc-title">Calendar</span><span class="cc-dot live"></span></div>' +
    '<div class="cc-tab" data-id="c"><span class="cc-icon" style="background:hsl(146, 45%, 45%)">D</span><span class="cc-title">Drive  ⚠</span><span class="cc-attention"></span><span class="cc-dot cold"></span></div>' +
    '<div class="cc-group" data-tauri-drag-region="" style="background:rgb(22,41,44)">Ops</div>' +
    '<div class="cc-tab" data-id="d"><span class="cc-icon" style="background:hsl(148, 45%, 45%)">G</span><span class="cc-title">Grafana</span><span class="cc-dot cold"></span></div>' +
    "</div></div>";
  assert.equal(serialize(sb.list), expected);
  assert.equal(sb.list.querySelectorAll(".cc-contains-active").length, 0);
  assert.ok(sb.list.querySelectorAll(".cc-tab").every((r) => !(r.listeners.contextmenu || []).length));
});

test("a warn reason shows on hover over the marked title", () => {
  const root = installDom();
  const sb = new Sidebar(root, { onSelect() {} }, {});
  sb.update({
    title: "w", colour: "#1a9e8f", density: "compact",
    tabs: [
      row("a", "api", null, { warn: "directory not found: /x" }),
      row("b", "web", null, { warn: true }),
    ],
  });
  const a = rowOf(sb, "a").querySelector(".cc-title");
  assert.equal(a.textContent, "api  ⚠");
  assert.equal(a.getAttribute("title"), "directory not found: /x");
  const b = rowOf(sb, "b").querySelector(".cc-title");
  assert.equal(b.textContent, "web  ⚠");
  assert.equal(b.getAttribute("title"), null);
});

test("collapsing the active tab's group: its head stands in, and ⌃Tab steps from the head", () => {
  assert.equal(navAnchor(fleet(), ["h1"], "m2"), "h1");
  assert.equal(navAnchor(fleet(), [], "m2"), "m2");
  assert.equal(navAnchor(fleet(), ["h1"], "nope"), "nope");
  const selected = [];
  const sb = mountFleet({ onSelect: (id) => selected.push(id), onToggleGroup() {} }, { collapsed: ["h1"], active: "m2" });
  assert.ok(rowOf(sb, "h1").classList.contains("cc-contains-active"));
  assert.ok(!rowOf(sb, "h1").classList.contains("active"));
  sb.selectByOffset(1);
  assert.deepEqual(selected, ["other"], "the step after the head, not a jump to the list's start");
  sb.update({ title: "w", active: "m2", tabs: fleet(), collapsed: ["h1"] });
  sb.selectByOffset(-1);
  assert.deepEqual(selected, ["other", "loose"]);
  // Expanded, the member itself is highlighted and the head carries no stand-in mark.
  const open = mountFleet({}, { active: "m2" });
  assert.ok(!rowOf(open, "h1").classList.contains("cc-contains-active"));
  assert.ok(rowOf(open, "m2").classList.contains("active"));
});

test("a liveOnly cycle from a cold active tab steps to its live neighbour", () => {
  const selected = [];
  const tabs = [row("a", "one", null, { live: true }), row("b", "two", null), row("c", "three", null, { live: true }), row("d", "four", null, { live: true })];
  const sb = mountFleet({ onSelect: (id) => selected.push(id) }, { tabs, active: "b" });
  sb.selectByOffset(1, { liveOnly: true });
  assert.deepEqual(selected, ["c"], "the next live tab after b, not the first live tab");
});

test("a disabled disclosure arrow fires nothing", () => {
  const selected = [];
  const sb = mountFleet({ onSelect: (id) => selected.push(id) });
  const arrow = rowOf(sb, "h1").querySelector(".cc-disclosure");
  assert.ok(arrow.hasAttribute("disabled"));
  fire(arrow, "click");
  assert.deepEqual(selected, [], "nor does the click fall through to select the head");
});

test("a head with no members has a blank where the arrow would be", () => {
  const lone = mountFleet({ onToggleGroup() {} }, { tabs: [row("h", "Solo", "h", { head: true, groupName: "Solo" })] });
  const head = rowOf(lone, "h");
  assert.ok(!head.querySelector(".cc-disclosure"));
  assert.equal(head.firstChild.getAttribute("class"), "cc-disclosure-blank");
});

test("banner_contextmenu_fires_with_coords", () => {
  const menus = [];
  const sb = mountFleet({ onBannerMenu: (at) => menus.push(at) });
  const ev = fire(sb.banner, "contextmenu", { clientX: 7, clientY: 9 });
  assert.deepEqual(menus, [{ x: 7, y: 9 }]);
  assert.ok(ev.defaultPrevented, "the app's menu replaces the webview's");
});

test("no_banner_listener_without_callback", () => {
  const bare = mountFleet();
  assert.equal(fire(bare.banner, "contextmenu").defaultPrevented, false);
  assert.ok(!(bare.banner.listeners.contextmenu || []).length);
});

test("revealRow_clears_a_search_hiding_the_row", () => {
  const sb = mountFleet();
  sb.searchInput.value = "solo";
  fire(sb.searchInput, "input");
  assert.equal(rowOf(sb, "loose"), null, "the search hides it");
  const r = sb.revealRow("loose");
  assert.ok(r && r.dataset.id === "loose");
  assert.equal(sb.query, "");
  assert.equal(sb.revealRow("nope"), null);
});

// ── mirror sections: the pinned Open + Background sections, each with a collapsible header ──


test("backgroundTabs: running or ghost session, unloaded, DTO order; missing list → []", () => {
  const tabs = [
    { id: "a", presence: "ghost" },
    { id: "b", presence: "on" },
    { id: "c", presence: "ghost" },
    { id: "d", presence: "ghost", live: true },
    { id: "e", presence: "ghost", detached: true },
    { id: "f", presence: "off" },
    { id: "g", presence: "on", live: true },
    { id: "h" },
  ];
  assert.deepEqual(backgroundTabs(tabs).map((t) => t.id), ["a", "b", "c"]);
  assert.deepEqual(backgroundTabs(undefined), []);
});

const ghosts = () => [
  row("g1", "crashed", "work", { presence: "ghost" }),
  row("ok", "fine", "work", { presence: "off" }),
  row("lv", "open", "work", { presence: "ghost", live: true }),
];
function mountSections(dto = {}, storage = installStorage()) {
  const root = installDom();
  globalThis.localStorage = storage;
  const sb = new Sidebar(root, {}, { storageKey: "w" });
  sb.update({ title: "w", colour: null, density: "comfortable", tabs: ghosts(), backgroundSection: true, ...dto });
  return sb;
}
const heads = (sb) => sb.openEl.querySelectorAll(".cc-group").map((h) => h.querySelector(".cc-section-label").textContent);
const mirrorIds = (sb) => sb.openEl.querySelectorAll(".cc-tab[data-mirror]").map((r) => r.dataset.id);
const headOf = (sb, title) => sb.openEl.querySelectorAll(".cc-group").find((h) => h.querySelector(".cc-section-label").textContent === title);

test("Background section: collapsed by default — header only, no mirrors", () => {
  const sb = mountSections();
  assert.deepEqual(heads(sb), ["Background"]);
  const head = headOf(sb, "Background");
  assert.equal(head.querySelector(".cc-disclosure").getAttribute("aria-expanded"), "false");
  assert.ok(head.hasAttribute("data-collapsed"));
  assert.deepEqual(mirrorIds(sb), []);
});

test("Background section: arrow click expands, persists \"0\", mirrors appear", () => {
  const storage = installStorage();
  const sb = mountSections({}, storage);
  fire(headOf(sb, "Background").querySelector(".cc-disclosure"), "click");
  assert.equal(storage.getItem("cc-section:w:background"), "0");
  assert.deepEqual(mirrorIds(sb), ["g1"], "a live ghost is open, not recoverable");
  const again = mountSections({}, storage);
  assert.deepEqual(mirrorIds(again), ["g1"], "the expanded state is remembered");
});

test("section header: a click on its body toggles like the arrow, and it is no drag region", () => {
  const storage = installStorage();
  const sb = mountSections({ windowDrag: true }, storage);
  const head = headOf(sb, "Background");
  assert.ok(!head.hasAttribute("data-tauri-drag-region"));
  fire(head.querySelector(".cc-section-label"), "click");
  assert.equal(storage.getItem("cc-section:w:background"), "0");
  assert.deepEqual(mirrorIds(sb), ["g1"]);
  fire(headOf(sb, "Background"), "click");
  assert.equal(storage.getItem("cc-section:w:background"), "1");
  assert.deepEqual(mirrorIds(sb), []);
});

test("Background section: no recoverable tabs or flag off → no header", () => {
  assert.deepEqual(heads(mountSections({ tabs: [row("ok", "fine", null, { presence: "off" }), row("lv", "open", null, { presence: "on", live: true })] })), []);
  assert.deepEqual(heads(mountSections({ backgroundSection: undefined })), []);
});

test("Open section: expanded by default and collapsible", () => {
  const storage = installStorage();
  const sb = mountSections({ openSection: true, backgroundSection: false }, storage);
  assert.deepEqual(heads(sb), ["Open"]);
  assert.deepEqual(mirrorIds(sb), ["lv"]);
  fire(headOf(sb, "Open").querySelector(".cc-disclosure"), "click");
  assert.equal(storage.getItem("cc-section:w:open"), "1");
  assert.deepEqual(mirrorIds(sb), []);
  assert.deepEqual(heads(sb), ["Open"], "a collapsed section keeps its header");
});

test("setPresence: ghost or on adds a Background mirror, off removes it", () => {
  const storage = installStorage();
  storage.setItem("cc-section:w:background", "0");
  const sb = mountSections({}, storage);
  sb.setPresence("ok", "on");
  assert.deepEqual(mirrorIds(sb), ["g1", "ok"], "a running session behind an unloaded tab");
  sb.setPresence("g1", "off");
  assert.deepEqual(mirrorIds(sb), ["ok"]);
  sb.setPresence("ok", "ghost");
  assert.deepEqual(mirrorIds(sb), ["ok"], "on → ghost stays in the section");
  sb.setPresence("ok", "off");
  assert.deepEqual(heads(sb), [], "the last one leaving takes the header with it");
});

test("a live ghost tab mirrors in Open only; setLive on a Background tab moves its mirror to Open", () => {
  const storage = installStorage();
  storage.setItem("cc-section:w:background", "0");
  const sb = mountSections({ openSection: true }, storage);
  assert.deepEqual(heads(sb), ["Open", "Background"]);
  assert.deepEqual(mirrorIds(sb), ["lv", "g1"]);
  sb.setLive("g1", true);
  assert.deepEqual(heads(sb), ["Open"]);
  assert.deepEqual(mirrorIds(sb), ["g1", "lv"]);
});

test("dimming marker: data-rows only while an expanded section has rows", () => {
  const storage = installStorage();
  const sb = mountSections({}, storage);
  assert.ok(!sb.openEl.hasAttribute("data-rows"), "a lone collapsed header does not dim the list");
  fire(headOf(sb, "Background").querySelector(".cc-disclosure"), "click");
  assert.ok(sb.openEl.hasAttribute("data-rows"));
});

test("nav skips Background mirrors", () => {
  const storage = installStorage();
  storage.setItem("cc-section:w:background", "0");
  const sb = mountSections({}, storage);
  assert.deepEqual(mirrorIds(sb), ["g1"]);
  assert.equal(sb._navRows().length, ghosts().length);
});

test("an armed Open mirror survives probe sweeps that move no tab between sections", () => {
  const storage = installStorage();
  storage.setItem("cc-section:w:background", "0");
  // A fresh pair per mount: `setPresence` patches the records it was handed.
  const tabs = () => [
    row("x", "armed", "work", { live: true, presence: "on", killable: true }),
    row("y", "cold", "work", { presence: "off" }),
  ];
  const arm = (sb) => {
    fire(sb.openEl.querySelector('.cc-tab[data-id="x"]').querySelector(".cc-presence"), "click");
    assert.equal(sb.controls.armed, "x");
  };
  const sb = mountSections({ openSection: true, tabs: tabs() }, storage);
  arm(sb);
  sb.setPresence("x", "on");
  sb.setPresence("y", "off");
  assert.equal(sb.controls.armed, "x", "a sweep that changes no section keeps the confirm row");
  sb.setPresence("y", "ghost");
  assert.equal(sb.controls.armed, "x", "a section repaint re-seats the armed mirror");
  const mirror = sb.openEl.querySelector('.cc-tab[data-id="x"]');
  assert.ok(mirror.classList.contains("confirming"), "on the mirror it was armed on");
  assert.ok(!sb.mainEl.querySelector('.cc-tab[data-id="x"]').classList.contains("confirming"));

  // With Background off, a tab turning ghost changes nothing visible — no repaint, still armed.
  const off = mountSections({ openSection: true, backgroundSection: false, tabs: tabs() }, storage);
  arm(off);
  off.setPresence("y", "ghost");
  assert.equal(off.controls.armed, "x");
});

test("a search hides the mirror sections, so the main list it narrows is not dimmed", () => {
  const storage = installStorage();
  storage.setItem("cc-section:w:background", "0");
  const tabs = [
    row("a", "alpha", null, { presence: "ghost" }),
    row("z", "zeta", null, { presence: "ghost" }),
  ];
  const sb = mountSections({ tabs }, storage);
  const search = (q) => {
    sb.searchInput.value = q;
    fire(sb.searchInput, "input");
  };
  assert.deepEqual(mirrorIds(sb), ["a", "z"]);
  assert.ok(sb.openEl.hasAttribute("data-rows"));
  search("zeta");
  assert.deepEqual(heads(sb), []);
  assert.deepEqual(mirrorIds(sb), []);
  assert.ok(!sb.openEl.hasAttribute("data-rows"), "nothing dims the main list");
  assert.ok(sb.mainEl.querySelector('.cc-tab[data-id="z"]'));
  sb.setPresence("a", "on");
  assert.deepEqual(mirrorIds(sb), [], "a targeted repaint keeps them hidden");
  search("");
  assert.deepEqual(mirrorIds(sb), ["a", "z"]);
});

// ── the pinned "Incoming" section (opt-in `incoming`: items waiting on an action) ──

const incomingItems = () => [
  {
    id: "in-1", title: "Quarterly budget", icon: "icons/sheet.svg",
    actions: [{ id: "add", label: "Add" }, { id: "add-active", label: "Add to active" }, { id: "open", label: "Open" }, { id: "dismiss", label: "Dismiss" }],
  },
  {
    id: "in-2", title: "https://example.com/private", problem: "Not a document",
    actions: [{ id: "add", label: "Add" }, { id: "add-active", label: "Add to active", disabled: "No active group" }],
  },
];
// The fake DOM takes compound selectors only, so descend one step at a time.
const incomingItem = (sb, item) => sb.list.querySelector(".cc-incoming").querySelector('[data-incoming="' + item + '"]');
const incomingBtn = (sb, item, action) => incomingItem(sb, item).querySelector('[data-action="' + action + '"]');

test("incoming_section_lists_every_item_above_open", () => {
  const sb = mountFleet({}, { incoming: incomingItems() });
  const section = sb.list.children[0];
  assert.ok(section.classList.contains("cc-incoming"), "above .cc-open and .cc-main");
  assert.ok(sb.list.children[1].classList.contains("cc-open"));
  assert.match(section.querySelector(".cc-group").textContent, /Incoming\D*2/);
  assert.deepEqual(section.querySelectorAll(".cc-inbox-item").map((r) => r.dataset.incoming), ["in-1", "in-2"]);
  assert.equal(incomingItem(sb, "in-1").querySelector("img").getAttribute("src"), "icons/sheet.svg");
  assert.equal(incomingItem(sb, "in-1").querySelector(".cc-inbox-problem"), null);
  assert.equal(incomingItem(sb, "in-2").querySelector(".cc-inbox-problem").textContent, "Not a document");
  assert.equal(incomingItem(sb, "in-2").querySelector(".cc-inbox-title").getAttribute("title"), "https://example.com/private");
  assert.equal(incomingItem(sb, "in-1").querySelectorAll("[data-action]").length, 4);
});

test("incoming_action_fires_with_ids_and_a_disabled_one_does_not", () => {
  const fired = [];
  const sb = mountFleet({ onIncomingAction: (item, action, at) => fired.push([item, action, typeof at.x]) }, { incoming: incomingItems() });
  fire(incomingBtn(sb, "in-1", "add"), "click");
  assert.deepEqual(fired, [["in-1", "add", "number"]]);
  const off = incomingBtn(sb, "in-2", "add-active");
  assert.ok(off.hasAttribute("disabled"));
  assert.equal(off.getAttribute("title"), "No active group");
  fire(off, "click");
  assert.equal(fired.length, 1);
  // The row is not a tab: a click on a button neither selects nor reaches a row handler.
  assert.equal(sb.active, "loose");
});

test("incoming_absent_or_empty_renders_nothing_and_ignores_search", () => {
  const none = mountFleet();
  assert.equal(none.list.querySelector(".cc-incoming"), null);
  assert.ok(none.list.children[0].classList.contains("cc-open"));
  assert.equal(mountFleet({}, { incoming: [] }).list.querySelector(".cc-incoming"), null);
  const sb = mountFleet({}, { incoming: incomingItems() });
  sb.searchInput.value = "zzz-no-match";
  fire(sb.searchInput, "input");
  assert.equal(sb.list.querySelectorAll(".cc-inbox-item").length, 2, "a search does not filter it");
  // Dropping `incoming` on the next update removes the section.
  sb.update({ title: "w", active: "loose", tabs: fleet() });
  assert.equal(sb.list.querySelector(".cc-incoming"), null);
});

test("incoming_rows_are_outside_keyboard_nav", () => {
  const selected = [];
  const sb = mountFleet({ onSelect: (id) => selected.push(id) }, { incoming: incomingItems() });
  sb.selectByIndex(1);
  assert.deepEqual(selected, ["loose"]);
});

test("incoming_action_without_a_callback_fires_nothing_and_does_not_throw", () => {
  const sb = mountFleet({}, { incoming: incomingItems() });
  assert.doesNotThrow(() => fire(incomingBtn(sb, "in-1", "add"), "click"));
  assert.equal(sb.active, "loose");
});

test("a cold killable ghost: its dot arms the confirm row — ☠ discards, ⏻ disabled with why", () => {
  const root = installDom();
  globalThis.localStorage = installStorage();
  const fired = [];
  const sb = new Sidebar(
    root,
    { onDestroy: (id) => fired.push(["destroy", id]), onSuspend: (id) => fired.push(["suspend", id]) },
    { storageKey: "w" },
  );
  const tab = row("g", "crashed", null, { presence: "on", killable: true, suspendable: true });
  sb.update({ title: "w", colour: null, density: "comfortable", tabs: [tab] });
  sb.setPresence("g", "ghost");
  const r = rowOf(sb, "g");
  const dot = r.querySelector(".cc-presence");
  assert.ok(dot.classList.contains("kill"), "a ghost that went cold keeps a kill affordance");
  fire(dot, "click");
  assert.equal(sb.controls.armed, "g");
  const suspend = r.querySelector(".cc-confirm-suspend");
  const destroy = r.querySelector(".cc-confirm-destroy");
  assert.ok(suspend.classList.contains("cc-disabled"));
  assert.match(suspend.title, /nothing running/);
  assert.equal(destroy.title, "Discard the restorable session");
  fire(suspend, "click");
  assert.deepEqual(fired, []);
  fire(destroy, "click");
  assert.deepEqual(fired, [["destroy", "g"]]);
});

test("an armed row stays armed across a DTO push, and disarms once the push ends or removes it", () => {
  const root = installDom();
  globalThis.localStorage = installStorage();
  const fired = [];
  const sb = new Sidebar(root, { onSuspend: (id) => fired.push(id) }, { storageKey: "w" });
  const tabs = (xPresence) => [
    row("x", "second", null, { live: true, presence: xPresence, killable: true, suspendable: true }),
    row("y", "first", null, { live: true, presence: "on", suspendable: true }),
  ];
  const push = (t) => sb.update({ title: "w", colour: null, density: "comfortable", tabs: t });
  push(tabs("on"));
  fire(rowOf(sb, "x").querySelector(".cc-presence"), "click");
  push(tabs("on")); // another tab's agents closing, one refresh each
  push(tabs("on"));
  assert.equal(sb.controls.armed, "x");
  assert.ok(rowOf(sb, "x").classList.contains("confirming"), "the rebuilt row shows the confirm");
  fire(rowOf(sb, "x").querySelector(".cc-confirm-suspend"), "click");
  assert.deepEqual(fired, ["x"], "⏻ on the rebuilt row fires");
  sb.controls.disarm(); // the press animation's own disarm

  fire(rowOf(sb, "x").querySelector(".cc-presence"), "click");
  push(tabs("ghost"));
  assert.equal(sb.controls.armed, null, "its session changed state");
  push(tabs("on"));
  fire(rowOf(sb, "x").querySelector(".cc-presence"), "click");
  assert.equal(sb.controls.armed, "x");
  push(tabs("on").slice(1));
  assert.equal(sb.controls.armed, null, "its record went");
});

test("an armed row disarms when its session changes state, not on a repeat report", () => {
  const root = installDom();
  globalThis.localStorage = installStorage();
  const sb = new Sidebar(root, {}, { storageKey: "w" });
  const tab = row("g", "crashed", null, { presence: "ghost", killable: true });
  sb.update({ title: "w", colour: null, density: "comfortable", tabs: [tab] });
  fire(rowOf(sb, "g").querySelector(".cc-presence"), "click");
  sb.setPresence("g", "ghost");
  assert.equal(sb.controls.armed, "g", "a probe re-reporting the same state leaves it armed");
  sb.setPresence("g", "off");
  assert.equal(sb.controls.armed, null);
});

// ── the standard header: title-row nav, the URL toolbar, the downloads button ──

function mountHeader(cfg = {}, cb = {}) {
  const root = installDom();
  const sb = new Sidebar(root, cb, cfg);
  sb.update({ title: "Work", colour: null, density: "comfortable", tabs: [] });
  return sb;
}
const titleRow = (sb) => sb.banner.querySelector(".cc-title-row");
const toolbar = (sb) => sb.banner.querySelector('[id="cc-toolbar"]');
const tick = () => new Promise((r) => setImmediate(r));

test("nav_renders_requested_buttons_in_fixed_order", () => {
  const sb = mountHeader({ nav: ["home", "back"] });
  const nav = titleRow(sb).querySelector(".cc-nav");
  assert.ok(nav, "the pill sits on the title row");
  assert.deepEqual(nav.querySelectorAll("button").map((b) => b.dataset.nav), ["back", "home"]);
  const kids = titleRow(sb).children;
  assert.ok(kids.indexOf(titleRow(sb).querySelector(".cc-name")) < kids.indexOf(nav.parentNode), "name left, nav right");
  assert.equal(mountHeader({}).banner.querySelector(".cc-nav"), null, "no nav requested → no pill");
});

test("nav_click_fires_onNav", () => {
  const fired = [];
  const sb = mountHeader({ nav: ["back", "forward", "reload", "home"] }, { onNav: (a) => fired.push(a) });
  sb.setNavEnabled(true);
  for (const b of sb.banner.querySelectorAll(".cc-nav-btn")) fire(b, "click");
  assert.deepEqual(fired, ["back", "forward", "reload", "home"]);
});

test("setNavEnabled_false_turns_off_with_reason_and_keeps_the_tooltip", () => {
  const fired = [];
  const sb = mountHeader({ nav: ["back", "reload"] }, { onNav: (a) => fired.push(a) });
  const [back, reload] = sb.banner.querySelectorAll(".cc-nav-btn");
  sb.setNavEnabled(true);
  assert.ok(!back.classList.contains("off"));
  assert.equal(back.getAttribute("aria-disabled"), "false");
  assert.equal(back.title, "Back");
  sb.setNavEnabled(false);
  assert.ok(back.classList.contains("off"));
  assert.equal(back.getAttribute("aria-disabled"), "true");
  assert.ok(!back.hasAttribute("disabled"), "never `disabled`: WebKit would drop the tooltip");
  assert.equal(back.title, "Back — no tab open");
  assert.equal(reload.title, "Reload — no tab open");
  fire(back, "click");
  assert.deepEqual(fired, [], "an off button ignores clicks");
});

test("title_row_controls_are_one_wrapping_group", () => {
  const sb = mountHeader({ nav: ["back", "home"], downloads: true });
  const row = titleRow(sb);
  const group = row.querySelector(".cc-title-controls");
  assert.ok(group, "the controls share one element");
  assert.deepEqual(row.children, [row.querySelector(".cc-name"), group], "name, then the controls");
  assert.deepEqual(group.children, [group.querySelector(".cc-downloads"), group.querySelector(".cc-nav")]);
  assert.equal(titleRow(mountHeader({})).querySelector(".cc-title-controls"), null, "no controls → no group");
  assert.equal(
    titleRow(mountHeader({ urlField: { placeholder: "x" }, downloads: true })).querySelector(".cc-title-controls"),
    null,
    "downloads in the toolbar leaves the title row bare",
  );
});

test("unload_all_leads_the_title_controls_and_is_off_while_nothing_is_loaded", () => {
  assert.equal(mountHeader({ nav: ["back"] }).banner.querySelector(".cc-unload-all"), null, "absent without onUnloadAll");
  const fired = [];
  const sb = mountHeader({ nav: ["back"] }, { onUnloadAll: () => fired.push(1) });
  const group = titleRow(sb).querySelector(".cc-title-controls");
  const btn = group.querySelector(".cc-unload-all");
  assert.equal(group.children[0], btn, "before the nav pill");
  assert.ok(btn.classList.contains("off"));
  assert.equal(btn.title, "Unload all — nothing loaded");
  fire(btn, "click");
  assert.deepEqual(fired, [], "an off button ignores clicks");
  // A popped-out tab's window keeps it; a live or active one counts.
  sb.update({ title: "Work", tabs: [{ id: "a", title: "A", live: true, detached: true }] });
  assert.ok(btn.classList.contains("off"));
  sb.update({ title: "Work", active: "b", tabs: [{ id: "b", title: "B" }] });
  assert.ok(!btn.classList.contains("off"), "the active tab counts as loaded");
  assert.equal(btn.title, "Unload all");
  fire(btn, "click");
  assert.deepEqual(fired, [1]);
  sb.update({ title: "Work", active: null, tabs: [{ id: "b", title: "B" }] });
  assert.ok(btn.classList.contains("off"));
  sb.setLive("b", true);
  assert.ok(!btn.classList.contains("off"), "a targeted setLive repaints it");
});

test("urlField_renders_toolbar_and_submits_on_enter", async () => {
  const submitted = [];
  const sb = mountHeader(
    { urlField: { placeholder: "Open a page" } },
    { onUrlSubmit: (v) => (submitted.push(v), Promise.resolve()) },
  );
  const tb = toolbar(sb);
  assert.ok(tb, "the toolbar row exists");
  const input = tb.querySelector(".cc-url");
  assert.equal(input.tagName, "INPUT");
  assert.equal(input.getAttribute("placeholder"), "Open a page");
  input.value = "https://example.com";
  fire(input, "keydown", { key: "a" });
  assert.deepEqual(submitted, [], "only Enter submits");
  fire(input, "keydown", { key: "Enter" });
  assert.deepEqual(submitted, ["https://example.com"]);
  await tick();
  assert.equal(input.value, "", "a resolved submit clears the field");
});

test("url_submit_rejection_sets_error", async () => {
  const sb = mountHeader({ urlField: { placeholder: "x" } }, { onUrlSubmit: () => Promise.reject(new Error("bad link")) });
  const input = toolbar(sb).querySelector(".cc-url");
  input.value = "nope";
  fire(input, "keydown", { key: "Enter" });
  await tick();
  assert.equal(sb._errorText.textContent, "Error: bad link");
  assert.equal(input.value, "nope", "a rejected submit keeps what was typed");
});

test("downloads_in_toolbar_when_urlField", () => {
  const rects = [];
  const sb = mountHeader({ urlField: { placeholder: "x" }, downloads: true }, { onDownloads: (r) => rects.push(r) });
  const tb = toolbar(sb);
  const btn = tb.querySelector(".cc-downloads");
  assert.ok(btn, "the button is in the toolbar");
  assert.equal(tb.children.indexOf(btn), tb.children.indexOf(tb.querySelector(".cc-url")) + 1, "after the field");
  assert.equal(titleRow(sb).querySelector(".cc-downloads"), null);
  assert.equal(btn.title, "Downloads");
  fire(btn, "click");
  assert.deepEqual(rects, [{ x: 0, y: 0, width: 0, height: 0 }]);
});

test("downloads_on_title_row_before_nav_without_urlField", () => {
  const sb = mountHeader({ nav: ["back"], downloads: true });
  assert.equal(toolbar(sb), null);
  const kids = titleRow(sb).children;
  const btn = titleRow(sb).querySelector(".cc-downloads");
  assert.ok(btn);
  const group = titleRow(sb).querySelector(".cc-title-controls").children;
  assert.equal(group.indexOf(btn) + 1, group.indexOf(titleRow(sb).querySelector(".cc-nav")), "immediately before the nav");
  assert.equal(kids.indexOf(btn), -1, "inside the controls group");
});

test("setDownloads_sets_state_classes", () => {
  const sb = mountHeader({ downloads: true });
  const btn = sb.banner.querySelector(".cc-downloads");
  const cls = () => ["cc-dl-active", "cc-dl-unseen", "cc-dl-failed"].filter((c) => btn.classList.contains(c));
  assert.deepEqual(cls(), []);
  sb.setDownloads({ active: true, unseen: true, unseenFailed: false });
  assert.deepEqual(cls(), ["cc-dl-active", "cc-dl-unseen"]);
  sb.setDownloads({ active: false, unseen: true, unseenFailed: true });
  assert.deepEqual(cls(), ["cc-dl-failed"], "a failure among the unseen shows red, not blue");
  sb.setDownloads({ active: false, unseen: false, unseenFailed: false });
  assert.deepEqual(cls(), []);
});

test("no_toolbar_without_urlField_or_downloads", () => {
  const sb = mountHeader({ nav: ["back"] });
  assert.equal(toolbar(sb), null);
  assert.equal(sb.banner.querySelector(".cc-downloads"), null);
  assert.equal(sb.banner.querySelector(".cc-url"), null);
});

test("header_option_is_gone", () => {
  const header = document.createElement("div");
  header.className = "app-header";
  const sb = mountHeader({ header });
  assert.equal(sb.banner.querySelector(".app-header"), null);
  assert.equal(sb.root.querySelector(".app-header"), null);
});

test("the title row and toolbar are drag surfaces; their controls are not", () => {
  const sb = mountHeader({ nav: ["back"], urlField: { placeholder: "x" }, downloads: true });
  assert.ok(titleRow(sb).hasAttribute("data-tauri-drag-region"));
  assert.ok(toolbar(sb).hasAttribute("data-tauri-drag-region"));
  assert.ok(titleRow(sb).querySelector(".cc-title-controls").hasAttribute("data-tauri-drag-region"), "the gaps between controls");
  for (const n of sb.banner.querySelectorAll("button").concat(sb.banner.querySelectorAll("input"))) {
    assert.ok(!n.hasAttribute("data-tauri-drag-region"));
  }
  sb.update({ title: "Work", windowDrag: false, tabs: [] });
  assert.ok(!titleRow(sb).hasAttribute("data-tauri-drag-region"));
  assert.ok(!toolbar(sb).hasAttribute("data-tauri-drag-region"));
});

// ── the empty state: the app's mark over the content area while no tab is active ──

test("emptyState_shows_only_while_no_tab_is_active", () => {
  const root = installDom();
  const empty = document.createElement("div");
  const sb = new Sidebar(root, {}, { emptyState: empty });
  assert.ok(empty.classList.contains("cc-empty-state"), "chrome-core styles the element");
  const shown = () => empty.classList.contains("cc-shown");
  sb.update({ title: "Work", tabs: [] });
  assert.ok(shown(), "no tab to select → shown");
  sb.update({ title: "Work", tabs: [{ id: "a", title: "A" }] });
  assert.ok(!shown(), "the component selected the first tab, which covers the content area");
  sb.setActive(null);
  assert.ok(shown(), "a cleared selection shows it at once");
  sb.select("a");
  assert.ok(!shown());
  sb.update({ title: "Work", active: null, tabs: [{ id: "a", title: "A" }] });
  assert.ok(shown(), "the app cleared it");
  sb.update({ title: "Work", active: "a", tabs: [{ id: "a", title: "A" }] });
  assert.ok(!shown(), "the app selected a tab");
});

test("no_emptyState_configured_mounts_and_updates_as_before", () => {
  const sb = mountHeader({});
  assert.doesNotThrow(() => sb.update({ title: "Work", tabs: [] }));
});

// ── collapsible sidebar (opt-in through `hole`) ──

const { collapseKey } = require("../assets/sidebar.js");

/** A clock whose timers run only when the test says so. */
function manualClock() {
  const timers = new Map();
  let next = 1;
  return {
    set(fn) {
      timers.set(next, fn);
      return next++;
    },
    clear(id) {
      timers.delete(id);
    },
    run() {
      const due = [...timers.values()];
      timers.clear();
      for (const fn of due) fn();
    },
  };
}

// ── ranked search results ──

test("usesNow: a use fades by half each half-life", () => {
  assert.equal(usesNow(undefined, 0), 0);
  assert.equal(usesNow([8, 0], 0), 8);
  assert.equal(usesNow([8, 0], USE_HALF_LIFE_MS), 4);
  assert.equal(usesNow([8, 1000], 0), 8, "a clock set back never inflates it");
});

test("rankMatches: a closer match leads, use outweighs it, ties keep the list's order", () => {
  const tabs = [
    { id: "sub", title: "software" },
    { id: "word", title: "my warden" },
    { id: "pre", title: "warden app" },
    { id: "exact", title: "Ward" },
    { id: "path", title: "x", tree: true, treePath: ["ward"] },
  ];
  const ids = (q, uses = {}) => rankMatches(tabs, q, (id) => uses[id] || 0).map((t) => t.id);
  assert.equal(rankMatches(tabs, " ", () => 0), tabs);
  assert.deepEqual(ids("war"), ["pre", "exact", "word", "sub", "path"]);
  assert.deepEqual(ids("ward"), ["exact", "pre", "word", "path"]);
  assert.equal(ids("war", { word: 1 })[0], "word", "one use lifts a word match over an unused prefix");
  assert.equal(ids("war", { sub: 100 })[0], "sub");
  assert.equal(ids("ward", { path: 1 })[0], "exact", "one use does not lift a path match over the tab's own name");
});

/** A sidebar that keeps uses, its clock driven by hand. `use(id)` selects a tab and lets it stand. */
function mountUses(dto = {}, cb = {}) {
  const root = installDom();
  const store = installStorage();
  const clock = manualClock();
  const mount = () => {
    const sb = new Sidebar(root, cb, { storageKey: "w", clock });
    sb.update({ title: "w", active: "loose", tabs: fleet(), ...dto });
    return sb;
  };
  const sb = mount();
  const use = (id) => {
    sb.select(id);
    clock.run();
  };
  const uses = () => JSON.parse(store.getItem("cc-uses:w") || "{}");
  return { sb, clock, mount, use, uses, store };
}

const searchFor = (sb, q) => {
  sb.searchInput.value = q;
  fire(sb.searchInput, "input");
  return mainIds(sb);
};

test("search results are one flat list ranked by use, across launches", () => {
  const { sb, use, mount } = mountUses({ collapsed: ["h1"] });
  assert.deepEqual(searchFor(sb, "fleet"), ["h1", "m1", "m2"]);
  assert.equal(sb.mainEl.querySelectorAll(".cc-group").length, 0, "no section headers");
  assert.ok(!rowOf(sb, "h1").querySelector(".cc-context"), "a group's head is the group");
  use("m2");
  assert.deepEqual(searchFor(sb, "fleet"), ["h1", "m2", "m1"], "the used member passes its sibling");
  assert.deepEqual(searchFor(sb, ""), ["loose", "h1", "other"], "the plain list keeps config order");
  assert.deepEqual(searchFor(mount(), "fleet"), ["h1", "m2", "m1"]);
});

test("Enter opens the most used match, and counts as a use of it", () => {
  const selected = [];
  const tabs = [row("loose", "scratch", null), row("a1", "api one", null), row("a2", "api two", null)];
  const { sb, clock, use, uses } = mountUses({ tabs }, { onSelect: (id) => selected.push(id) });
  use("a2");
  use("loose");
  searchFor(sb, "api");
  fire(sb.searchInput, "keydown", { key: "Enter" });
  clock.run();
  assert.equal(selected.at(-1), "a2");
  assert.equal(Math.round(uses().a2[0]), 2);
});

test("only a selection that stands counts as a use", () => {
  const { sb, clock, uses } = mountUses();
  sb.select("m1"); // passed on the way to m2
  sb.select("m2");
  clock.run();
  sb.select("m2"); // already shown
  clock.run();
  assert.deepEqual(Object.keys(uses()), ["m2"]);
  assert.equal(uses().m2[0], 1);
  sb.select("m1");
  sb.setActive("loose"); // the app moved on
  clock.run();
  assert.deepEqual(Object.keys(uses()), ["m2"]);
});

test("raising a popped-out tab counts as a use", () => {
  const tabs = fleet().map((t) => (t.id === "m1" ? { ...t, detached: true } : t));
  const { use, uses } = mountUses({ tabs });
  use("m1");
  assert.deepEqual(Object.keys(uses()), ["m1"]);
});

test("a faded use is dropped, and an unreadable store counts as empty", () => {
  const { sb, use, uses, store } = mountUses();
  store.setItem("cc-uses:w", JSON.stringify({ m1: [1, 0] }));
  use("m2");
  assert.deepEqual(Object.keys(uses()), ["m2"]);
  store.setItem("cc-uses:w", "{");
  assert.deepEqual(searchFor(sb, "beta"), ["m2"]);
});

// ── collapsing ──

function mountCollapsible({ title = "Club", tabs = [], active, storage, cb = {}, cfg = {} } = {}) {
  const root = installDom();
  const store = storage || installStorage();
  globalThis.localStorage = store;
  const hole = new FakeNode("div");
  const clock = manualClock();
  const calls = { layout: 0, resize: [] };
  const sb = new Sidebar(
    root,
    { onLayout: () => calls.layout++, onResize: (w) => calls.resize.push(w), ...cb },
    { appName: "flotilla", storageKey: "flotilla:sidebar-width", hole, clock, ...cfg },
  );
  sb.update({ title, colour: null, density: "comfortable", tabs, active });
  return { sb, root, hole, clock, calls, store };
}
const rail = (root) => root.querySelector('[id="cc-rail"]');
const peeking = ({ root, hole }) => root.classList.contains("cc-peek") && hole.classList.contains("cc-hole-peek");

test("collapseKey: per storage key and window title", () => {
  assert.equal(collapseKey("flotilla:sidebar-width", "Club"), "flotilla:sidebar-width:collapsed:Club");
});

test("no hole, no collapse", () => {
  const sb = mountHeader({ appName: "curator" });
  assert.equal(sb.root.querySelector(".cc-sidebar-toggle"), null);
  assert.equal(rail(sb.root), null);
  sb.toggleSidebar(); // localStorage is undefined here: any persistence would throw
  assert.equal(sb.sidebarCollapsed, false);
  assert.ok(!sb.root.classList.contains("cc-collapsed"));
});

test("toggle collapses and persists", () => {
  const m = mountCollapsible();
  const key = "flotilla:sidebar-width:collapsed:Club";
  fire(m.root.querySelector(".cc-sidebar-toggle"), "click");
  assert.equal(m.sb.sidebarCollapsed, true);
  assert.ok(m.root.classList.contains("cc-collapsed"));
  assert.ok(m.hole.classList.contains("cc-hole") && m.hole.classList.contains("cc-hole-collapsed"));
  assert.equal(m.store.getItem(key), "1");
  assert.equal(m.calls.layout, 1);
  m.sb.toggleSidebar();
  assert.ok(!m.root.classList.contains("cc-collapsed"));
  assert.ok(!m.hole.classList.contains("cc-hole-collapsed"));
  assert.equal(m.store.getItem(key), null);
  assert.equal(m.calls.layout, 2);
});

test("collapse state is per window title", () => {
  const storage = installStorage();
  storage.setItem("flotilla:sidebar-width:collapsed:A", "1");
  assert.equal(mountCollapsible({ title: "A", storage }).sb.sidebarCollapsed, true);
  assert.equal(mountCollapsible({ title: "B", storage }).sb.sidebarCollapsed, false);
});

test("renaming the window keeps its collapsed state", () => {
  const m = mountCollapsible({ title: "A" });
  m.sb.setSidebarCollapsed(true);
  m.sb.update({ title: "B", tabs: [] });
  assert.equal(m.sb.sidebarCollapsed, true);
  assert.equal(m.store.getItem("flotilla:sidebar-width:collapsed:B"), "1");
  assert.equal(m.store.getItem("flotilla:sidebar-width:collapsed:A"), null);
});

test("collapsed strip shows the active tab's title", () => {
  const m = mountCollapsible({ tabs: [{ id: "v", title: "Volunteers" }], active: "v" });
  const name = () => m.root.querySelector(".cc-titlebar-name").textContent;
  assert.equal(name(), "flotilla");
  m.sb.setSidebarCollapsed(true);
  assert.equal(name(), "Volunteers");
  m.sb.setSidebarCollapsed(false);
  assert.equal(name(), "flotilla");
});

test("rail hover peeks after the dwell", () => {
  const m = mountCollapsible({ storage: (() => { const s = installStorage(); s.setItem("flotilla:sidebar-width", "300"); return s; })() });
  m.sb.setSidebarCollapsed(true);
  const before = m.calls.layout;
  fire(rail(m.root), "pointerenter");
  assert.ok(!peeking(m), "not before the dwell");
  m.clock.run();
  assert.ok(peeking(m));
  assert.equal(document.documentElement.style._props["--cc-peek-w"], "300px");
  assert.equal(m.calls.layout, before + 1);
});

test("a brief rail hover does not peek", () => {
  const m = mountCollapsible();
  m.sb.setSidebarCollapsed(true);
  fire(rail(m.root), "pointerenter");
  fire(rail(m.root), "pointerleave");
  m.clock.run();
  assert.ok(!peeking(m));
});

function peeked(opts) {
  const m = mountCollapsible(opts);
  m.sb.setSidebarCollapsed(true);
  fire(rail(m.root), "pointerenter");
  m.clock.run();
  assert.ok(peeking(m));
  return m;
}

test("a destroyed sidebar ignores window blur and mouseleave", () => {
  const live = peeked();
  const before = live.calls.layout;
  fire(window, "blur");
  assert.ok(!peeking(live), "a live sidebar ends its peek on blur");
  assert.equal(live.calls.layout, before + 1);

  const m = peeked();
  m.sb.destroy();
  const after = m.calls.layout;
  fire(window, "blur");
  fire(document.documentElement, "mouseleave");
  assert.ok(peeking(m), "the destroyed one is left as it was");
  assert.equal(m.calls.layout, after);
});

test("a destroyed sidebar leaves no listener on its mount container", () => {
  const m = peeked();
  m.sb.destroy();
  m.root.classList.add("cc-away");
  const after = m.calls.layout;
  fire(m.root, "pointermove");
  fire(m.root, "pointerleave");
  m.clock.run();
  fire(m.root, "focusout");
  fire(m.root, "pointerenter");
  assert.ok(m.root.classList.contains("cc-away"), "pointermove no longer clears cc-away");
  assert.ok(peeking(m), "pointerleave and focusout no longer end the peek");
  assert.equal(m.calls.layout, after, "nor reach the host's onLayout");
  assert.equal(m.sb._peeking, false, "destroy resets the peek flag");
});

test("pointerAway ends a peek", () => {
  const m = peeked();
  const before = m.calls.layout;
  m.sb.pointerAway();
  assert.ok(!peeking(m));
  assert.ok(m.root.classList.contains("cc-collapsed"), "still collapsed");
  assert.equal(m.calls.layout, before + 1);
});

test("leaving the sidebar ends a peek after the grace", () => {
  const m = peeked();
  fire(m.root, "pointerleave");
  fire(m.root, "pointerenter");
  m.clock.run();
  assert.ok(peeking(m), "came back within the grace");
  fire(m.root, "pointerleave");
  m.clock.run();
  assert.ok(!peeking(m));
});

test("leaving the window ends a peek", () => {
  const m = peeked();
  fire(document.documentElement, "mouseleave");
  assert.ok(!peeking(m));
});

test("peek holds while a field inside has focus", () => {
  const m = peeked();
  document.activeElement = m.sb.searchInput;
  m.sb.pointerAway();
  assert.ok(peeking(m), "typing keeps it open");
  document.activeElement = null;
  fire(m.sb.searchInput, "focusout", { relatedTarget: null });
  assert.ok(!peeking(m), "focus gone and the pointer away → closes");
});

test("focusSearch peeks a collapsed sidebar", () => {
  const m = mountCollapsible();
  m.sb.setSidebarCollapsed(true);
  let focused = false;
  m.sb.searchInput.focus = () => (focused = true);
  m.sb.focusSearch();
  assert.ok(peeking(m));
  assert.ok(focused);
});

test("collapse keeps the stored width", () => {
  const s = installStorage();
  s.setItem("flotilla:sidebar-width", "300");
  const m = mountCollapsible({ storage: s });
  const resizes = m.calls.resize.length;
  m.sb.setSidebarCollapsed(true);
  m.sb.setSidebarCollapsed(false);
  assert.equal(m.calls.resize.length, resizes, "collapsing never reports a width");
  assert.equal(s.getItem("flotilla:sidebar-width"), "300");
});

test("expanding while peeking clears the peek", () => {
  const m = peeked();
  m.sb.setSidebarCollapsed(false);
  assert.ok(!m.root.classList.contains("cc-peek"));
  assert.ok(!m.hole.classList.contains("cc-hole-peek"));
  assert.ok(!m.hole.classList.contains("cc-hole-collapsed"));
});

test("focusUrlField peeks a collapsed sidebar", () => {
  const m = mountCollapsible({ cfg: { urlField: { placeholder: "Open" } } });
  m.sb.setSidebarCollapsed(true);
  m.sb.focusUrlField();
  assert.ok(peeking(m));
});

test("revealRow peeks a collapsed sidebar", () => {
  const m = mountCollapsible({ tabs: [{ id: "v", title: "Volunteers" }], active: "v" });
  m.sb.setSidebarCollapsed(true);
  assert.ok(m.sb.revealRow("v"));
  assert.ok(peeking(m));
});

test("a field that lost the window's focus no longer holds a peek", () => {
  const m = peeked();
  document.activeElement = m.sb.searchInput;
  m.sb.pointerAway();
  assert.ok(peeking(m), "still typing");
  document.hasFocus = () => false; // a click on the content: activeElement stays on the field
  fire(window, "blur");
  assert.ok(!peeking(m));
});

test("pointer movement in the column counts as inside after pointerAway", () => {
  const m = peeked();
  document.activeElement = m.sb.searchInput;
  m.sb.pointerAway();
  fire(m.root, "pointermove", { timeStamp: performance.now() + 1000 });
  document.activeElement = null;
  fire(m.sb.searchInput, "focusout", { relatedTarget: null }); // a row's mousedown moved focus
  assert.ok(peeking(m), "the pointer is in the column");
});

test("a collapsed sidebar flags errors, updates and incoming on its toggle", () => {
  const m = mountCollapsible();
  const flagged = () => m.root.querySelector(".cc-sidebar-toggle").classList.contains("cc-notice");
  m.sb.setError("Couldn't save");
  assert.ok(!flagged(), "expanded, the bar itself shows");
  m.sb.setSidebarCollapsed(true);
  assert.ok(flagged());
  m.sb.clearError();
  assert.ok(!flagged());
  m.sb.setUpdate({ version: "1.2.0" });
  assert.ok(flagged());
  m.sb.clearUpdate();
  m.sb.update({ title: "Club", tabs: [], incoming: [{ id: "i", title: "doc", actions: [] }] });
  assert.ok(flagged());
});

test("peek takes the sidebar's laid-out width", () => {
  const s = installStorage();
  s.setItem("flotilla:sidebar-width", "400");
  const m = mountCollapsible({ storage: s });
  m.root.style.width = "360px"; // the host clamped it to a narrow window
  m.sb.setSidebarCollapsed(true);
  fire(rail(m.root), "pointerenter");
  m.clock.run();
  assert.equal(document.documentElement.style._props["--cc-peek-w"], "360px");
});

// ── the collapsed rail's look (DTO `rail`, `toggleCount`) ──

const railStyle = () => document.documentElement.getAttribute("data-rail");

test("the rail is a handle unless the DTO picks another style", () => {
  const m = mountCollapsible();
  assert.equal(railStyle(), "handle");
  for (const style of ["edge", "map"]) {
    m.sb.update({ title: "Club", tabs: [], rail: style });
    assert.equal(railStyle(), style);
  }
  m.sb.update({ title: "Club", tabs: [], rail: "bogus" });
  assert.equal(railStyle(), "handle");
});

test("a map rail holds a mark per tab: active, live and wanting attention", () => {
  const tabs = [
    { id: "a", title: "a", live: true },
    { id: "b", title: "b", live: false },
    { id: "c", title: "c", live: false, attention: true },
  ];
  const m = mountCollapsible({ tabs, active: "a" });
  assert.equal(rail(m.root).querySelectorAll(".cc-rail-mark").length, 0, "only a map rail draws marks");
  m.sb.update({ title: "Club", tabs, active: "a", rail: "map" });
  const marks = () => rail(m.root).querySelectorAll(".cc-rail-mark");
  const has = (cls) => marks().filter((n) => n.classList.contains(cls)).map((n) => n.dataset.id);
  assert.deepEqual(marks().map((n) => n.dataset.id), ["a", "b", "c"]);
  assert.deepEqual(has("active"), ["a"]);
  assert.deepEqual(has("live"), ["a"]);
  assert.deepEqual(has("attention"), ["c"]);
  m.sb.setActive("b");
  assert.deepEqual(has("active"), ["b"]);
  assert.deepEqual(has("live"), ["a", "b"], "the active tab is live");
  m.sb.setAttention("c", null);
  m.sb.setAttention("a", 3);
  assert.deepEqual(has("attention"), ["a"]);
  m.sb.setLive("c", true);
  assert.deepEqual(has("live"), ["a", "b", "c"]);
});

test("a map rail fills a popped-out tab's mark, as its row's dot", () => {
  const tabs = [
    { id: "a", title: "a", live: true },
    { id: "p", title: "p", live: false, detached: true },
  ];
  const m = mountCollapsible({ tabs, active: "a" });
  m.sb.update({ title: "Club", tabs, active: "a", rail: "map" });
  const mark = rail(m.root).querySelector('[data-id="p"]');
  assert.ok(mark.classList.contains("live"));
  assert.ok(m.sb._rowsById("p")[0].querySelector(".cc-dot").classList.contains("live"));
});

test("dotLive: live, detached or active", () => {
  assert.equal(dotLive({ id: "a", live: true }, null), true);
  assert.equal(dotLive({ id: "a", detached: true }, null), true);
  assert.equal(dotLive({ id: "a" }, "a"), true);
  assert.equal(dotLive({ id: "a" }, "b"), false);
});

test("toggleCount puts the tab count on a collapsed sidebar's toggle", () => {
  const tabs = [{ id: "a", title: "a" }, { id: "b", title: "b" }];
  const m = mountCollapsible({ tabs });
  const toggle = () => m.root.querySelector(".cc-sidebar-toggle");
  const count = () => {
    const c = toggle().querySelector(".cc-toggle-count");
    return c ? c.textContent : null;
  };
  m.sb.setSidebarCollapsed(true);
  assert.equal(count(), null, "off unless asked for");
  m.sb.update({ title: "Club", tabs, toggleCount: true });
  assert.equal(count(), "2");
  assert.match(toggle().title, /2 tabs/);
  m.sb.setSidebarCollapsed(false);
  assert.equal(count(), null, "expanded, the list itself shows");
});

// ── drag to move (opt-in: `onMoveTab`, rows marked `movable`) ──

// flotilla's shape again, with an app-keyed headless run ("unsorted") and its members movable.
const movers = () => [
  row("u1", "loose doc", "unsorted", { groupName: "Unsorted", movable: true }),
  row("h1", "Fleet", "h1", { head: true, groupName: "Fleet" }),
  row("m1", "alpha", "h1", { groupName: "Fleet", movable: true }),
  row("h2", "Club", "h2", { head: true, groupName: "Club" }),
];

function mountMovers(cb, dto = {}) {
  const root = installDom();
  const sb = new Sidebar(root, cb, {});
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", tabs: movers(), ...dto });
  return sb;
}

/** Press `from`, move past the threshold onto `over`, release. */
/** A pointer event over `node`, as the page delivers it: to `window`, where the drag listens. */
const overNode = (node, type, props) => fire(window, type, { ...props, target: node });

function dragRow(sb, from, over, release = true) {
  fire(from, "mousedown", { button: 0, clientX: 10, clientY: 10 });
  overNode(over, "mousemove", { clientX: 10, clientY: 40, buttons: 1 });
  if (release) fire(window, "mouseup", {});
}

test("drag_moves_a_row_onto_another_section", () => {
  const moved = [];
  const sb = mountMovers({ onMoveTab: (id, group) => moved.push([id, group]) });
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h2"));
  assert.deepEqual(moved, [["m1", "h2"]]);
  // Onto a headless run's text header, and onto one of its rows.
  dragRow(sb, rowOf(sb, "m1"), sb.mainEl.querySelector('.cc-group[data-drop-group="unsorted"]'));
  dragRow(sb, rowOf(sb, "u1"), rowOf(sb, "m1"));
  assert.deepEqual(moved.slice(1), [["m1", "unsorted"], ["u1", "h1"]]);
  assert.ok(!sb.list.classList.contains("cc-dragging"));
});

test("drag_lights_the_target_and_cancels_on_its_own_section_or_escape", () => {
  const moved = [];
  const sb = mountMovers({ onMoveTab: (id, group) => moved.push([id, group]) });
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h2"), false);
  assert.ok(sb.list.classList.contains("cc-dragging"));
  assert.ok(rowOf(sb, "m1").classList.contains("cc-drag-source"));
  assert.ok(rowOf(sb, "h2").classList.contains("cc-drop-over"));
  assert.ok(!rowOf(sb, "h1").classList.contains("cc-drop-over"));
  // A repaint mid-drag keeps the decoration.
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", tabs: movers() });
  assert.ok(rowOf(sb, "h2").classList.contains("cc-drop-over"));
  fire(window, "keydown", { key: "Escape" });
  fire(window, "mouseup", {});
  // Its own section is no target.
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h1"));
  assert.deepEqual(moved, []);
  assert.ok(!sb.mainEl.querySelector(".cc-drop-over"));
});

test("a_press_that_never_travels_is_a_click_and_a_drag_release_is_not", () => {
  const moved = [];
  const selected = [];
  const sb = mountMovers({ onMoveTab: (id, g) => moved.push([id, g]), onSelect: (id) => selected.push(id) });
  fire(rowOf(sb, "m1"), "mousedown", { button: 0, clientX: 10, clientY: 10 });
  overNode(rowOf(sb, "m1"), "mousemove", { clientX: 12, clientY: 11, buttons: 1 });
  fire(window, "mouseup", {});
  fire(rowOf(sb, "m1"), "click");
  assert.deepEqual(selected, ["m1"]);
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h2"));
  fire(rowOf(sb, "h2"), "click");
  assert.deepEqual(selected, ["m1"], "the release that ended the drag selects nothing");
  assert.equal(moved.length, 1);
});

const settle = () => new Promise((r) => setTimeout(r, 5));

test("an update during a press keeps the pressed row until the release, then paints", async () => {
  const selected = [];
  const sb = mountMovers({ onSelect: (id) => selected.push(id) });
  const pressed = rowOf(sb, "u1");
  fire(pressed, "mousedown", { button: 1, clientX: 10, clientY: 10 });
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", tabs: movers().map((t) => ({ ...t, title: t.title + "!" })) });
  assert.equal(rowOf(sb, "u1"), pressed, "the pressed row is still on screen");
  fire(window, "mouseup", {});
  fire(pressed, "click");
  assert.deepEqual(selected, ["u1"]);
  assert.equal(rowOf(sb, "u1"), pressed, "nothing repaints before the click has run");
  await settle();
  assert.notEqual(rowOf(sb, "u1"), pressed);
  assert.match(rowOf(sb, "u1").textContent, /loose doc!/);
});

test("a press holds the mirror sections' repaint, and a blur ends the press", async () => {
  const sb = mountSections({ openSection: true });
  const before = sb.list.querySelector(".cc-tab");
  fire(before, "mousedown", { button: 0 });
  const open = mirrorIds(sb);
  sb.setLive("g1", true);
  assert.deepEqual(mirrorIds(sb), open, "the Open section waits for the release");
  fire(window, "blur");
  await settle();
  assert.ok(mirrorIds(sb).includes("g1"));
});

test("a release outside the page ends the press: a move arrives with no button down", async () => {
  const sb = mountMovers({});
  fire(rowOf(sb, "u1"), "mousedown", { button: 0, clientX: 10, clientY: 10 });
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", tabs: movers().slice(0, 2) });
  assert.ok(rowOf(sb, "m1"));
  fire(window, "mousemove", { clientX: 10, clientY: 40, buttons: 0 });
  await settle();
  assert.equal(rowOf(sb, "m1"), undefined);
});

test("a move with no button down that hasn't travelled ends nothing: the first click into an unfocused window", async () => {
  const selected = [];
  const sb = mountMovers({ onSelect: (id) => selected.push(id), onMoveTab() {} });
  const pressed = rowOf(sb, "m1");
  fire(pressed, "mousedown", { button: 0, clientX: 10, clientY: 10 });
  fire(window, "mousemove", { clientX: 11, clientY: 10, buttons: 0 });
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", tabs: movers() });
  assert.equal(rowOf(sb, "m1"), pressed, "the press still holds the repaint");
  fire(window, "mouseup", {});
  fire(pressed, "click");
  assert.deepEqual(selected, ["m1"]);
  await settle();
});

test("drag_is_opt_in_per_row_and_callback_and_off_under_search", () => {
  // No callback: nothing is a target, no row lifts.
  const bare = mountMovers({});
  assert.ok(!bare.mainEl.querySelector("[data-drop-group]"));
  dragRow(bare, rowOf(bare, "m1"), rowOf(bare, "h2"), false);
  assert.ok(!bare.list.classList.contains("cc-dragging"));
  // A head, and a row not marked movable, never lift.
  const moved = [];
  const sb = mountMovers({ onMoveTab: (id, g) => moved.push([id, g]) });
  dragRow(sb, rowOf(sb, "h1"), rowOf(sb, "h2"));
  assert.deepEqual(moved, []);
  // A search shows part of each group: no dragging.
  sb.query = "a";
  sb._paintList();
  assert.ok(!sb.mainEl.querySelector("[data-drop-group]"));
});

test("drop_sections_show_as_zones_only_while_dragging_and_only_when_empty", () => {
  const moved = [];
  const tabs = movers().filter((t) => t.group !== "unsorted");
  const sb = mountMovers({ onMoveTab: (id, g) => moved.push([id, g]) }, { tabs, dropSections: [{ group: "unsorted", label: "Unsorted" }] });
  assert.ok(!sb.mainEl.querySelector(".cc-drop-zone"));
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h2"), false);
  const zone = sb.mainEl.querySelector(".cc-drop-zone");
  assert.equal(zone.textContent, "Unsorted");
  assert.equal(sb.mainEl.children[0], zone);
  overNode(zone, "mousemove", { clientX: 10, clientY: 50, buttons: 1 });
  fire(window, "mouseup", {});
  assert.deepEqual(moved, [["m1", "unsorted"]]);
  assert.ok(!sb.mainEl.querySelector(".cc-drop-zone"));
  // With rows of its own, the section is its own target: no zone.
  const full = mountMovers({ onMoveTab() {} }, { dropSections: [{ group: "unsorted", label: "Unsorted" }] });
  dragRow(full, rowOf(full, "m1"), rowOf(full, "h2"), false);
  assert.ok(!full.mainEl.querySelector(".cc-drop-zone"));
  fire(window, "mouseup", {});
});

test("the_open_section_drags_and_takes_drops_like_the_main_list", () => {
  const moved = [];
  const sb = mountMovers({ onMoveTab: (id, g) => moved.push([id, g]) });
  installStorage(); // the Open section reads its persisted collapse state
  const tabs = movers().map((t) => (["u1", "h2", "m1"].includes(t.id) ? { ...t, live: true } : t));
  sb.update({ title: "w", colour: null, density: "comfortable", active: "h1", openSection: true, tabs });
  const mirror = (id) => sb.openEl.querySelector('.cc-tab[data-id="' + id + '"]');
  // A mirror row lifts, and the source and target light in both sections.
  dragRow(sb, mirror("u1"), mirror("h2"), false);
  assert.ok(sb.list.classList.contains("cc-dragging"));
  assert.ok(mirror("u1").classList.contains("cc-drag-source"));
  assert.ok(rowOf(sb, "u1").classList.contains("cc-drag-source"));
  assert.ok(mirror("h2").classList.contains("cc-drop-over"));
  assert.ok(rowOf(sb, "h2").classList.contains("cc-drop-over"));
  fire(window, "mouseup", {});
  // A main row onto a mirror, and a mirror member onto a main head.
  dragRow(sb, rowOf(sb, "m1"), mirror("u1"));
  dragRow(sb, mirror("m1"), rowOf(sb, "h2"));
  assert.deepEqual(moved, [["u1", "h2"], ["m1", "unsorted"], ["m1", "h2"]]);
  assert.ok(!sb.list.querySelector(".cc-drop-over, .cc-drag-source"));
});

test("a_drag_released_outside_the_page_is_cancelled", () => {
  const moved = [];
  const sb = mountMovers({ onMoveTab: (id, g) => moved.push([id, g]) });
  dragRow(sb, rowOf(sb, "m1"), rowOf(sb, "h2"), false);
  overNode(rowOf(sb, "h2"), "mousemove", { clientX: 10, clientY: 60, buttons: 0 });
  fire(window, "mouseup", {});
  assert.deepEqual(moved, []);
  assert.ok(!sb.list.classList.contains("cc-dragging"));
});

// ── RowControls: the dot slots and confirm row outside `Sidebar` ──

test("presenceClass: busy pulses only an on dot", () => {
  assert.equal(presenceClass("on", { busy: true }, true), "cc-presence on busy");
  assert.equal(presenceClass("on", { busy: true, killable: true }, true), "cc-presence on busy kill");
  assert.equal(presenceClass("ghost", { busy: true, killable: true }, false), "cc-presence ghost kill");
});

test("canSuspend/endIntent: suspendReason disables ⏻ but the row still arms", () => {
  const t = { id: "a", killable: true, suspendable: true, presence: "on", suspendReason: "x" };
  assert.equal(canSuspend({ suspendable: true, presence: "on", suspendReason: "x" }), false);
  assert.equal(endIntent(t, "suspend", null), "arm");
  assert.equal(canEnd(t), true);
});

/** A RowControls over two rows for each record (a list and its mirror), with `document`'s
 *  listeners on a node a test can fire at. */
function controlsFixture(records, extra = {}) {
  installDom();
  const doc = new FakeNode("document");
  document.addEventListener = (type, fn) => doc.addEventListener(type, fn);
  document.removeEventListener = (type, fn) => doc.removeEventListener(type, fn);
  const fired = [];
  const rows = new Map();
  const rc = new RowControls({
    rowsFor: (id) => rows.get(id) || [],
    tabOf: (id) => records.find((r) => r.id === id),
    onDestroy: (id) => fired.push(["destroy", id]),
    onSuspend: (id) => fired.push(["suspend", id]),
    onStart: (id) => fired.push(["start", id]),
    ...extra,
  });
  const build = (t) => {
    const row = new FakeNode("div");
    row.append(rc.presence(t, true));
    rc.confirm(row, t);
    return row;
  };
  for (const t of records) rows.set(t.id, [build(t), build(t)]);
  return { rc, rows, fired, doc, build };
}

test("RowControls: clicking an on+killable dot arms every row for the id; Escape disarms", () => {
  const { rc, rows, doc } = controlsFixture([{ id: "a", presence: "on", killable: true }]);
  const [r1, r2] = rows.get("a");
  fire(r1.querySelector(".cc-presence"), "click");
  assert.equal(rc.armed, "a");
  assert.ok(r1.classList.contains("confirming") && r1.classList.contains("cc-ctl-row"));
  // Arming paints the one row clicked; the mirror is armed by id, and `confirm` honours it on repaint.
  fire(doc, "keydown", { key: "Escape" });
  assert.equal(rc.armed, null);
  assert.ok(!r1.classList.contains("confirming") && !r2.classList.contains("confirming"));
});

test("RowControls: ☠ fires onDestroy with the armed id, then disarms", () => {
  let disarms = 0;
  const { rc, rows, fired } = controlsFixture([{ id: "a", presence: "on", killable: true }], {
    onDisarm: () => disarms++,
  });
  const [r1] = rows.get("a");
  rc.arm("a", r1);
  fire(r1.querySelector(".cc-confirm-destroy"), "click");
  assert.deepEqual(fired, [["destroy", "a"]]);
  fire(r1, "animationend");
  assert.equal(rc.armed, null);
  assert.ok(disarms >= 1);
});

test("RowControls: ⏻ with suspendReason is .cc-disabled, titled with the reason, and fires nothing", () => {
  const t = { id: "a", presence: "on", killable: true, suspendable: true, suspendReason: "no resume command" };
  const { rc, rows, fired } = controlsFixture([t]);
  const [r1] = rows.get("a");
  rc.arm("a", r1);
  const sus = r1.querySelector(".cc-confirm-suspend");
  assert.ok(sus.classList.contains("cc-disabled"));
  assert.equal(sus.title, "no resume command");
  fire(sus, "click");
  assert.deepEqual(fired, []);
  assert.equal(rc.armed, "a");
});

test("RowControls: a ghost+startable dot on a live row fires onStart, not arm", () => {
  const { rc, rows, fired } = controlsFixture([{ id: "a", presence: "ghost", killable: true, startable: true }]);
  fire(rows.get("a")[0].querySelector(".cc-presence"), "click");
  assert.deepEqual(fired, [["start", "a"]]);
  assert.equal(rc.armed, null);
});

test("RowControls: confirm re-applies confirming to a fresh row while armed", () => {
  const t = { id: "a", presence: "on", killable: true };
  const { rc, rows, build } = controlsFixture([t]);
  rc.arm("a", rows.get("a")[0]);
  rows.set("a", []); // the repaint cleared the list
  const fresh = build(t);
  assert.ok(fresh.classList.contains("confirming"));
  assert.ok(fresh.classList.contains("cc-ctl-row"));
  rc.disarm();
  assert.ok(!build(t).classList.contains("confirming"));
});

test("RowControls: a row rebuilt after its session ended or changed comes back disarmed", () => {
  for (const after of [
    { id: "a", presence: "off", killable: true }, // the session went
    { id: "a", presence: "ghost", killable: true }, // it crashed to restorable
    { id: "a", presence: "on", suspendable: true, suspendReason: "busy" }, // nothing can end it
  ]) {
    const t = { id: "a", presence: "on", killable: true, suspendable: true };
    const { rc, rows, build } = controlsFixture([t]);
    rc.arm("a", rows.get("a")[0]);
    rows.set("a", []); // the host's repaint cleared its list
    const fresh = build(after);
    assert.ok(!fresh.classList.contains("confirming"), `rebuilt over ${JSON.stringify(after)}`);
    assert.equal(rc.armed, null);
  }
});

test("RowControls: revalidate disarms a record whose session changed in place", () => {
  const t = { id: "a", presence: "on", killable: true };
  const { rc, rows } = controlsFixture([t]);
  rc.arm("a", rows.get("a")[0]);
  rc.revalidate({ ...t });
  assert.equal(rc.armed, "a", "unchanged: stays armed");
  rc.revalidate({ ...t, presence: "off" });
  assert.equal(rc.armed, null);
});

test("RowControls: a fresh mirror beside a standing armed row stays plain", () => {
  const t = { id: "a", presence: "on", killable: true };
  const { rc, rows, build } = controlsFixture([t]);
  rc.arm("a", rows.get("a")[0]);
  assert.ok(!build(t).classList.contains("confirming"));
  assert.equal(rc.armed, "a");
});

test("RowControls: labels override the titles", () => {
  const t = {
    id: "a", presence: "on", killable: true, suspendable: true,
    labels: { end: "Close or sleep…", destroy: "Close", suspend: "Sleep" },
  };
  const { rows } = controlsFixture([t]);
  const [r1] = rows.get("a");
  assert.equal(r1.querySelector(".cc-presence").title, "Close or sleep…");
  assert.equal(r1.querySelector(".cc-confirm-destroy").title, "Close");
  assert.equal(r1.querySelector(".cc-confirm-suspend").title, "Sleep");
});

test("RowControls: attention is a dot, or a count pill for a number", () => {
  const { rc } = controlsFixture([]);
  assert.equal(rc.attention(true).className, "cc-attention");
  const pill = rc.attention(3);
  assert.ok(pill.classList.contains("cc-count"));
  assert.equal(pill.textContent, "3");
  const lock = rc.attention("lock");
  assert.ok(lock.classList.contains("cc-lock"));
  assert.ok(lock._html.startsWith("<svg"), "a padlock glyph");
  assert.equal(lock.title, "Waiting for your permission");
});

test("setAttention swaps a dot for the padlock in place, and back", () => {
  const sb = mountFleet();
  sb.setAttention("m1", true);
  sb.setAttention("m1", "lock");
  let a = rowOf(sb, "m1").querySelector(".cc-attention");
  assert.ok(a.classList.contains("cc-lock") && a._html.startsWith("<svg"));
  sb.setAttention("m1", true);
  a = rowOf(sb, "m1").querySelector(".cc-attention");
  assert.equal(a.className, "cc-attention");
  assert.equal(a._html, "");
  assert.ok(!a.title);
});

test("RowControls: the second click of a double-click on the dot doesn't fire the glyph under it", () => {
  const { rc, rows, fired } = controlsFixture([{ id: "a", presence: "on", killable: true, suspendable: true }]);
  const [r1] = rows.get("a");
  fire(r1.querySelector(".cc-presence"), "click", { detail: 1 });
  fire(r1.querySelector(".cc-confirm-suspend"), "click", { detail: 2 });
  assert.deepEqual(fired, []);
  assert.equal(rc.armed, "a");
  fire(r1.querySelector(".cc-confirm-suspend"), "click", { detail: 1 });
  assert.deepEqual(fired, [["suspend", "a"]]);
});

test("RowControls: a ghost's disabled ⏻ keeps the host's suspend label", () => {
  const t = { id: "a", presence: "ghost", killable: true, suspendable: true, labels: { suspend: "Sleep" } };
  const { rc, rows } = controlsFixture([t]);
  const [r1] = rows.get("a");
  rc.arm("a", r1);
  assert.equal(r1.querySelector(".cc-confirm-suspend").title, "Sleep — nothing running; already restorable");
});

test("a detached row's presence dot paints from its live dot, on birth as on every repaint", () => {
  const root = installDom();
  const sb = new Sidebar(root, { onStart() {} }, {});
  const t = { id: "p", title: "popped", live: false, detached: true, presence: "off", startable: true };
  sb.update({ title: "w", active: "a", tabs: [{ id: "a", title: "A", live: true }, t] });
  const pres = () => sb.list.querySelector('.cc-tab[data-id="p"]').querySelector(".cc-presence");
  // Running in its own window, so it can be started: the same paint `setPresence` would give it.
  assert.ok(pres().classList.contains("start"), "the full paint offers start");
  sb.setPresence("p", "off");
  assert.ok(pres().classList.contains("start"), "a repaint agrees");
});

test("setLive(false) on a detached tab keeps its dot live, as the full paint shows it", () => {
  const root = installDom();
  const sb = new Sidebar(root, {}, {});
  sb.update({ title: "w", active: "a", tabs: [{ id: "a", title: "A", live: true }, { id: "p", title: "P", live: true, detached: true }] });
  const dot = () => sb.list.querySelector('.cc-tab[data-id="p"]').querySelector(".cc-dot");
  // Popping a tab out drops its local surface; the app reports that, and the tab still runs.
  sb.setLive("p", false);
  assert.ok(dot().classList.contains("live"));
  sb.update({ title: "w", active: "a", tabs: sb.tabs });
  assert.ok(dot().classList.contains("live"));
});

test("collapsing the folder over an armed tree row disarms it, so a second requestEnd can't destroy blind", () => {
  const root = installDom();
  installStorage();
  const destroyed = [];
  const sb = new Sidebar(root, { onDestroy: (id) => destroyed.push(id) }, {});
  const tabs = [
    { id: "top", title: "top", group: "Dev", tree: true, treePath: [] },
    { id: "deep", title: "deep", group: "Dev", tree: true, treePath: ["gh"], killable: true },
  ];
  sb.update({ title: "w", active: "top", tabs });
  sb.requestEnd("deep", "destroy"); // arms the row, on screen
  assert.equal(sb.controls.armed, "deep");
  fire(sb.list.querySelector(".cc-folder"), "click"); // collapse "gh": the armed row goes
  assert.equal(sb.controls.armed, null, "no confirm row on screen, so nothing stays armed");
  sb.requestEnd("deep", "destroy");
  assert.deepEqual(destroyed, [], "the second request re-arms instead of destroying");
  assert.equal(sb.controls.armed, "deep");
  sb.destroy();
  clearTimeout(sb._armTimer);
});
