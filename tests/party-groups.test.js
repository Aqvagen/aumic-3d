import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePartyGroups,
  selectMember,
  movingMembers,
  splitGroup,
  joinGroups,
  movePartyMember,
  setMemberPose,
  relocateGroup,
} from "../src/core/party-groups.js";

const pose = (roomId, x, z, facing = 0) => ({ roomId, x, z, facing });
const FALLBACK = pose("room-a", -1, -1, 0);

function baseState() {
  return normalizePartyGroups(
    {
      participants: {
        a: pose("room-a", 1, 2, 0),
        b: pose("room-a", 3, 4, 1),
        c: pose("room-b", 5, 6, 2),
      },
      groups: [
        { id: "g-ab", members: ["a", "b"] },
        { id: "g-c", members: ["c"] },
      ],
      activeMember: "a",
    },
    ["a", "b", "c"],
    FALLBACK,
    "a",
  );
}

test("normalize retains poses/groups, removes stale ids, splits mixed rooms, and places new members", () => {
  const raw = {
    participants: {
      a: pose("room-a", 1, 2, 0.1),
      b: pose("room-b", 3, 4, 0.2),
      c: pose("room-a", 5, 6, 0.3),
      stale: pose("room-a", 9, 9, 0),
    },
    groups: [
      { id: "mixed", members: ["a", "b", "c", "stale"] },
      { id: "duplicate", members: ["b"] },
    ],
    activeMember: "stale",
  };
  const state = normalizePartyGroups(raw, ["a", "b", "c", "d"], pose("room-a", -1, -1, 0), "c");

  assert.deepEqual(state.participants, {
    a: pose("room-a", 1, 2, 0.1),
    b: pose("room-b", 3, 4, 0.2),
    c: pose("room-a", 5, 6, 0.3),
    d: pose("room-a", -1, -1, 0),
  });
  assert.equal(state.activeMember, "c");
  assert.deepEqual(state.groups, [
    { id: "mixed", members: ["a", "c", "d"] },
    { id: "group-1", members: ["b"] },
  ]);
  assert.deepEqual(raw.groups[0].members, ["a", "b", "c", "stale"]);
});

test("roster add/remove preserves old groups and falls back to a valid active member", () => {
  const base = baseState();
  const addedSameRoom = normalizePartyGroups(base, ["a", "b", "c", "d"], pose("room-a", 7, 7, 1), "a");
  assert.deepEqual(addedSameRoom.participants.d, pose("room-a", 7, 7, 1));
  assert.deepEqual(addedSameRoom.groups, [
    { id: "g-ab", members: ["a", "b", "d"] },
    { id: "g-c", members: ["c"] },
  ]);

  const addedOtherRoom = normalizePartyGroups(
    addedSameRoom,
    ["a", "b", "c", "d", "e"],
    pose("room-b", 8, 8, 3),
    "a",
  );
  assert.deepEqual(addedOtherRoom.groups, [
    { id: "g-ab", members: ["a", "b", "d"] },
    { id: "g-c", members: ["c"] },
    { id: "group-1", members: ["e"] },
  ]);

  const removed = normalizePartyGroups(addedOtherRoom, ["b", "c"], FALLBACK, "missing");
  assert.equal(removed.activeMember, "b");
  assert.deepEqual(Object.keys(removed.participants), ["b", "c"]);
  assert.deepEqual(removed.groups, [
    { id: "g-ab", members: ["b"] },
    { id: "g-c", members: ["c"] },
  ]);

  const empty = normalizePartyGroups(removed, [], FALLBACK, "b");
  assert.deepEqual(empty, { participants: {}, groups: [], activeMember: null });
});

test("normalize roundtrips a canonical state into fresh objects", () => {
  const base = baseState();
  const roundTrip = normalizePartyGroups(base, ["a", "b", "c"], pose("room-z", 99, 99, 9), "a");
  assert.deepEqual(roundTrip, base);
  assert.notStrictEqual(roundTrip, base);
  assert.notStrictEqual(roundTrip.participants, base.participants);
  assert.notStrictEqual(roundTrip.groups, base.groups);
  assert.notStrictEqual(roundTrip.participants.a, base.participants.a);
});

test("malformed raw data is sanitized and new ids join active only in the same room", () => {
  const state = normalizePartyGroups(
    {
      participants: {
        a: { roomId: "room-a", x: NaN, z: 0, facing: 0 },
        b: pose("room-b", 2, 2, 0),
        stale: pose("room-a", 9, 9, 0),
      },
      groups: [
        null,
        { id: "bad-members", members: "a" },
        { id: "mixed", members: ["a", "b", "a", "stale"] },
        { id: "mixed", members: ["new"] },
        { id: 17, members: ["c"] },
      ],
      activeMember: "stale",
    },
    ["a", "b", "new", "c"],
    pose("room-a", 7, 8, 0),
    "not-on-roster",
  );

  assert.deepEqual(state.participants, {
    a: pose("room-a", 7, 8, 0),
    b: pose("room-b", 2, 2, 0),
    new: pose("room-a", 7, 8, 0),
    c: pose("room-a", 7, 8, 0),
  });
  assert.equal(state.activeMember, "a");
  assert.deepEqual(state.groups, [
    { id: "mixed", members: ["b"] },
    { id: "group-1", members: ["a", "new", "c"] },
  ]);

  const noRaw = normalizePartyGroups(null, ["solo"], FALLBACK);
  assert.deepEqual(noRaw, {
    participants: { solo: FALLBACK },
    groups: [{ id: "group-1", members: ["solo"] }],
    activeMember: "solo",
  });
});

test("selectMember and movingMembers handle active switching and copies", () => {
  const state = baseState();
  assert.strictEqual(selectMember(state, "ghost"), state);
  assert.strictEqual(selectMember(state, null), state);

  const selected = selectMember(state, "b");
  assert.notStrictEqual(selected, state);
  assert.equal(selected.activeMember, "b");
  assert.equal(state.activeMember, "a");

  const members = movingMembers(selected);
  assert.deepEqual(members, ["a", "b"]);
  members.push("x");
  assert.deepEqual(movingMembers(selected), ["a", "b"]);
  assert.deepEqual(movingMembers(selected, "c"), ["c"]);
  assert.deepEqual(movingMembers(selected, "ghost"), []);
});

test("splitGroup separates one subset with a deterministic unique id and unchanged poses", () => {
  const state = normalizePartyGroups(
    {
      participants: {
        a: pose("room-a", 1, 1, 0),
        b: pose("room-a", 2, 2, 0),
        d: pose("room-a", 4, 4, 0),
        c: pose("room-b", 3, 3, 0),
      },
      groups: [
        { id: "g-main", members: ["a", "b", "d"] },
        { id: "group-1", members: ["c"] },
      ],
      activeMember: "a",
    },
    ["a", "b", "c", "d"],
    FALLBACK,
    "a",
  );

  const split = splitGroup(state, ["d", "b"]);
  assert.deepEqual(split.groups, [
    { id: "g-main", members: ["a"] },
    { id: "group-1", members: ["c"] },
    { id: "group-2", members: ["b", "d"] },
  ]);
  assert.deepEqual(split.participants, state.participants);
  assert.equal(split.activeMember, "a");
  assert.deepEqual(splitGroup(state, ["d", "b"]), split);
  assert.deepEqual(state.groups[0].members, ["a", "b", "d"]);
  assert.notStrictEqual(split.participants, state.participants);

  assert.strictEqual(splitGroup(state, []), state);
  assert.strictEqual(splitGroup(state, ["a", "b", "d"]), state);
  assert.strictEqual(splitGroup(state, ["a", "c"]), state);
  assert.strictEqual(splitGroup(state, ["a", "missing"]), state);
  assert.strictEqual(splitGroup(state, ["c"]), state);
});

test("joinGroups combines only same-room groups and refuses cross-room joins", () => {
  const state = normalizePartyGroups(
    {
      participants: {
        a: pose("room-a", 1, 1, 0),
        b: pose("room-a", 2, 2, 0),
        c: pose("room-a", 3, 3, 0),
        d: pose("room-a", 4, 4, 0),
        e: pose("room-b", 5, 5, 0),
      },
      groups: [
        { id: "g-a", members: ["a", "b"] },
        { id: "g-c", members: ["c", "d"] },
        { id: "g-e", members: ["e"] },
      ],
      activeMember: "b",
    },
    ["a", "b", "c", "d", "e"],
    FALLBACK,
    "b",
  );

  const joined = joinGroups(state, "a", "c");
  assert.deepEqual(joined.groups, [
    { id: "g-a", members: ["a", "b", "c", "d"] },
    { id: "g-e", members: ["e"] },
  ]);
  assert.deepEqual(joined.participants, state.participants);
  assert.equal(joined.activeMember, "b");
  assert.deepEqual(state.groups[0].members, ["a", "b"]);

  assert.strictEqual(joinGroups(state, "a", "e"), state);
  assert.strictEqual(joinGroups(state, "a", "b"), state);
  assert.strictEqual(joinGroups(state, "a", "ghost"), state);
});

test("setMemberPose updates coordinates only and rejects room changes", () => {
  const state = baseState();
  const updated = setMemberPose(state, "b", pose("room-a", 10, 20, 1.5));
  assert.deepEqual(updated.participants.b, pose("room-a", 10, 20, 1.5));
  assert.deepEqual(updated.participants.a, state.participants.a);
  assert.deepEqual(updated.groups, state.groups);
  assert.equal(updated.activeMember, state.activeMember);
  assert.deepEqual(state.participants.b, pose("room-a", 3, 4, 1));

  assert.strictEqual(setMemberPose(state, "b", pose("room-b", 10, 20, 1.5)), state);
  assert.strictEqual(setMemberPose(state, "ghost", pose("room-a", 1, 1, 1)), state);
  assert.strictEqual(setMemberPose(state, "b", { roomId: "room-a", x: 1, z: 2 }), state);
});

test("relocateGroup moves only its group, uses overrides, and defaults to previous coordinates", () => {
  const state = baseState();
  const moved = relocateGroup(state, "b", "room-c", {
    a: { x: 10, z: 20, facing: 0.5 },
    c: { x: 99, z: 99, facing: 9 },
  });

  assert.deepEqual(moved.participants.a, pose("room-c", 10, 20, 0.5));
  assert.deepEqual(moved.participants.b, pose("room-c", 3, 4, 1));
  assert.deepEqual(moved.participants.c, pose("room-b", 5, 6, 2));
  assert.deepEqual(moved.groups, state.groups);
  assert.equal(moved.activeMember, "a");
  assert.deepEqual(state.participants.a, pose("room-a", 1, 2, 0));
  assert.deepEqual(state.participants.b, pose("room-a", 3, 4, 1));

  const defaulted = relocateGroup(state, "a", "room-d");
  assert.deepEqual(defaulted.participants.a, pose("room-d", 1, 2, 0));
  assert.deepEqual(defaulted.participants.b, pose("room-d", 3, 4, 1));
  assert.deepEqual(defaulted.participants.c, state.participants.c);

  assert.strictEqual(relocateGroup(state, "ghost", "room-c"), state);
  assert.strictEqual(relocateGroup(state, "a", ""), state);
});


test("portrait transfer moves only the dragged member, preserves active character and physical poses",()=>{
  const old=normalizePartyGroups({
    participants:{a:pose("room-a",0,0),b:pose("room-a",1,0),c:pose("room-a",2,0),d:pose("room-b",0,0)},
    groups:[{id:"g-ab",members:["a","b"]},{id:"g-c",members:["c"]},{id:"g-d",members:["d"]}],
    activeMember:"a"
  },["a","b","c","d"],FALLBACK,"a");
  const next=movePartyMember(old,"b","c","room-a");
  assert.deepEqual(next.groups.map(g=>g.members),[["a"],["c","b"],["d"]]);
  assert.equal(next.activeMember,"a");
  assert.deepEqual(next.participants,old.participants);
  assert.deepEqual(old.groups[0].members,["a","b"]);
  const detach=movePartyMember(next,"b",null,"room-a");
  assert.deepEqual(detach.groups.map(g=>g.members),[["a"],["c"],["d"],["b"]]);
  assert.equal(movePartyMember(old,"b","d","room-a"),old);
  assert.equal(movePartyMember(old,"d",null,"room-a"),old);
  assert.equal(movePartyMember(old,"c",null,"room-a"),old);
  assert.equal(movePartyMember(old,"b","a","room-a"),old);
  const distant=setMemberPose(old,"c",pose("room-a",20,20));
  assert.equal(movePartyMember(distant,"b","c","room-a"),distant);
});
