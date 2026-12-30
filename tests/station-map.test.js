import test from "node:test";
import assert from "node:assert/strict";

import {
  makeMapState,
  grantMap,
  visitRoom,
  mapRoomStatus,
  visibleMap,
} from "../src/core/station-map.js";

test("makeMapState normalizes garbage and duplicates and folds visited into known", () => {
  const raw = {
    known: ["hab", "hab", "", null, 7, " lab "],
    visited: ["lab", "reactor", "reactor", "", NaN],
    sources: ["deck-a", "deck-a", "deck-b", false, null],
    extra: "ignored",
  };

  const state = makeMapState(raw);

  assert.deepEqual(state, {
    known: ["hab", "lab", "reactor"],
    visited: ["lab", "reactor"],
    sources: ["deck-a", "deck-b"],
  });
  assert.deepEqual(makeMapState(state), state);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  assert.deepEqual(makeMapState(null), {
    known: [],
    visited: [],
    sources: [],
  });
  assert.deepEqual(makeMapState({ known: "hab", visited: null, sources: {} }), {
    known: [],
    visited: [],
    sources: [],
  });
});

test("mapRoomStatus distinguishes unknown, known and visited rooms", () => {
  const state = {
    known: ["hab", "lab"],
    visited: ["lab"],
    sources: ["deck-a"],
  };

  assert.equal(mapRoomStatus(state, "hab"), "known");
  assert.equal(mapRoomStatus(state, "lab"), "visited");
  assert.equal(mapRoomStatus(state, "secret"), "unknown");
  assert.equal(mapRoomStatus(state, 42), "unknown");
  assert.equal(mapRoomStatus(state, "   "), "unknown");
});

test("grantMap is idempotent and combines different sources without mutating inputs", () => {
  const base = makeMapState({ known: ["hab"], visited: [], sources: [] });
  const catalog = {
    "deck-a": ["lab", "hab", "lab", "", null],
    "deck-b": ["reactor", "lab"],
    empty: [],
  };
  const baseSnapshot = JSON.stringify(base);
  const catalogSnapshot = JSON.stringify(catalog);

  const grantedA = grantMap(base, "deck-a", catalog);
  const grantedAAgain = grantMap(grantedA, "deck-a", catalog);
  const grantedAB = grantMap(grantedAAgain, "deck-b", catalog);
  const grantedABAgain = grantMap(grantedAB, "deck-b", catalog);

  assert.equal(JSON.stringify(base), baseSnapshot);
  assert.equal(JSON.stringify(catalog), catalogSnapshot);
  assert.deepEqual(base, { known: ["hab"], visited: [], sources: [] });
  assert.deepEqual(grantedA, {
    known: ["hab", "lab"],
    visited: [],
    sources: ["deck-a"],
  });
  assert.deepEqual(grantedAAgain, grantedA);
  assert.deepEqual(grantedAB, {
    known: ["hab", "lab", "reactor"],
    visited: [],
    sources: ["deck-a", "deck-b"],
  });
  assert.deepEqual(grantedABAgain, grantedAB);
  assert.deepEqual(grantMap(grantedAB, "deck-a", catalog), grantedAB);
  assert.deepEqual(grantMap(base, "empty", catalog), {
    known: ["hab"],
    visited: [],
    sources: ["empty"],
  });
});

test("grantMap reveals nothing for an unknown, empty or inherited source", () => {
  const state = makeMapState({
    known: ["hab"],
    visited: ["lab"],
    sources: ["deck-a"],
  });
  const catalog = { "deck-a": ["reactor"] };
  const before = JSON.stringify(state);

  const missing = grantMap(state, "missing", catalog);
  const inherited = grantMap(state, "toString", catalog);
  const emptySource = grantMap(state, "   ", { "": ["secret"] });

  assert.deepEqual(missing, state);
  assert.deepEqual(inherited, state);
  assert.deepEqual(emptySource, state);
  assert.notEqual(missing, state);
  assert.equal(JSON.stringify(state), before);
  assert.equal(mapRoomStatus(missing, "reactor"), "unknown");
});

test("visitRoom is independent of grants and only accepts eligible existing ids", () => {
  const start = makeMapState({ known: ["hab"], visited: [], sources: [] });
  const afterVisit = visitRoom(start, "reactor", ["hab", "reactor"]);

  assert.deepEqual(afterVisit, {
    known: ["hab", "reactor"],
    visited: ["reactor"],
    sources: [],
  });
  assert.equal(mapRoomStatus(afterVisit, "reactor"), "visited");
  assert.equal(mapRoomStatus(afterVisit, "secret"), "unknown");
  assert.deepEqual(visitRoom(afterVisit, "reactor", ["reactor"]), afterVisit);
  assert.deepEqual(visitRoom(start, "secret", ["hab", "reactor"]), start);
  assert.deepEqual(visitRoom(start, "missing", ["hab", "reactor"]), start);
  assert.deepEqual(visitRoom(start, "", ["hab"]), start);
  assert.deepEqual(afterVisit.known, ["hab", "reactor"]);
});

test("visibleMap returns only known rooms and edges between visible rooms", () => {
  const state = makeMapState({
    known: ["hab", "lab"],
    visited: ["lab"],
    sources: ["deck-a"],
  });
  const rooms = [
    {
      id: "hab",
      module: "A",
      name: "Habitat",
      rect: { x: 0, y: 0, w: 2, h: 1 },
      access: "public",
    },
    {
      id: "lab",
      module: "A",
      name: "Lab",
      rect: { x: 2, y: 0, w: 2, h: 1 },
      access: "crew",
    },
    {
      id: "secret",
      module: "X",
      name: "Secret Arena",
      rect: { x: 9, y: 9, w: 5, h: 5 },
      access: "hidden",
    },
    {
      id: "reactor",
      module: "X",
      name: "Reactor",
      rect: { x: 4, y: 0, w: 2, h: 1 },
      access: "crew",
    },
  ];
  const links = [
    { fromRoom: "hab", toRoom: "lab", label: "deck passage" },
    {
      fromRoom: "hab",
      toRoom: "secret",
      name: "Secret Arena",
      rect: { x: 9, y: 9, w: 5, h: 5 },
    },
    { fromRoom: "secret", toRoom: "lab", name: "Secret Arena" },
    { fromRoom: "lab", toRoom: "reactor", name: "Reactor" },
  ];
  const stateBefore = JSON.stringify(state);
  const roomsBefore = JSON.stringify(rooms);
  const linksBefore = JSON.stringify(links);

  const visible = visibleMap(state, rooms, links);

  assert.deepEqual(visible.rooms, [rooms[0], rooms[1]]);
  assert.deepEqual(visible.links, [{ fromRoom: "hab", toRoom: "lab" }]);
  assert.equal(JSON.stringify(state), stateBefore);
  assert.equal(JSON.stringify(rooms), roomsBefore);
  assert.equal(JSON.stringify(links), linksBefore);

  const serialized = JSON.stringify(visible);
  for (const forbidden of ["Secret Arena", "Reactor", '"secret"', '"reactor"']) {
    assert.equal(serialized.includes(forbidden), false);
  }

  visible.rooms[0].name = "Changed";
  visible.rooms[0].rect.x = 99;
  assert.equal(rooms[0].name, "Habitat");
  assert.equal(rooms[0].rect.x, 0);
});

test("state stays plain serializable JSON through grant and visit", () => {
  const initial = makeMapState({
    known: ["hab", "hab"],
    visited: ["lab"],
    sources: [],
  });
  const granted = grantMap(initial, "deck-a", {
    "deck-a": ["reactor", "lab", "reactor"],
  });
  const visited = visitRoom(granted, "airlock", ["airlock"]);
  const roundTrip = JSON.parse(JSON.stringify(visited));

  assert.deepEqual(Object.keys(visited), ["known", "visited", "sources"]);
  assert.equal(Array.isArray(visited.known), true);
  assert.equal(Array.isArray(visited.visited), true);
  assert.equal(Array.isArray(visited.sources), true);
  assert.deepEqual(roundTrip, visited);
  assert.equal(mapRoomStatus(roundTrip, "lab"), "visited");
  assert.equal(mapRoomStatus(roundTrip, "reactor"), "known");
  assert.equal(mapRoomStatus(roundTrip, "airlock"), "visited");
  assert.deepEqual(
    grantMap(roundTrip, "deck-a", { "deck-a": ["reactor", "lab"] }),
    roundTrip,
  );
});
