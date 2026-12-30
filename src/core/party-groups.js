const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isId = (v) => typeof v === "string" && v.length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function parsePose(value) {
  if (!isRecord(value) || !isId(value.roomId)) return null;
  if (!isNum(value.x) || !isNum(value.z) || !isNum(value.facing)) return null;
  return { roomId: value.roomId, x: value.x, z: value.z, facing: value.facing };
}

function clonePose(p) {
  return { roomId: p.roomId, x: p.x, z: p.z, facing: p.facing };
}

function cloneState(state) {
  const participants = Object.fromEntries(
    Object.keys(state.participants).map((id) => [id, clonePose(state.participants[id])])
  );
  return {
    participants,
    groups: state.groups.map((g) => ({ id: g.id, members: g.members.slice() })),
    activeMember: state.activeMember,
  };
}

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function findGroupIndex(state, memberId) {
  if (!state || !Array.isArray(state.groups) || !isId(memberId)) return -1;
  return state.groups.findIndex(
    (g) => isRecord(g) && Array.isArray(g.members) && g.members.includes(memberId)
  );
}

function nextGroupId(unavailable) {
  let n = 1;
  while (unavailable.has(`group-${n}`)) n += 1;
  return `group-${n}`;
}

function roomForMember(state, memberId) {
  if (!state || !isRecord(state.participants) || !hasOwn(state.participants, memberId)) return null;
  const pose = state.participants[memberId];
  return isRecord(pose) && isId(pose.roomId) ? pose.roomId : null;
}

export function normalizePartyGroups(raw, roster, fallbackPose, activeMember) {
  const rawObj = isRecord(raw) ? raw : {};
  const fallback = parsePose(fallbackPose) || { roomId: "unknown", x: 0, z: 0, facing: 0 };

  const rosterIds = [];
  const rosterSet = new Set();
  if (Array.isArray(roster)) {
    for (const id of roster) {
      if (isId(id) && !rosterSet.has(id)) {
        rosterSet.add(id);
        rosterIds.push(id);
      }
    }
  }

  let resolvedActive = null;
  if (rosterIds.length > 0) {
    for (const candidate of [activeMember, rawObj.activeMember, rosterIds[0]]) {
      if (rosterSet.has(candidate)) {
        resolvedActive = candidate;
        break;
      }
    }
  }

  const rawParticipants = isRecord(rawObj.participants) ? rawObj.participants : {};
  const entries = [];
  const existing = new Set();
  const fresh = new Set();
  for (const id of rosterIds) {
    const valid = hasOwn(rawParticipants, id) ? parsePose(rawParticipants[id]) : null;
    if (valid) {
      existing.add(id);
      entries.push([id, valid]);
    } else {
      fresh.add(id);
      entries.push([id, clonePose(fallback)]);
    }
  }
  const participants = Object.fromEntries(entries);

  const rawGroups = Array.isArray(rawObj.groups) ? rawObj.groups : [];
  const reserved = new Set();
  const candidates = [];
  for (const group of rawGroups) {
    if (!isRecord(group) || !Array.isArray(group.members)) continue;
    const rawId = isId(group.id) ? group.id : null;
    const members = [];
    const seen = new Set();
    for (const memberId of group.members) {
      if (isId(memberId) && existing.has(memberId) && !seen.has(memberId)) {
        seen.add(memberId);
        members.push(memberId);
      }
    }
    if (members.length === 0) continue;
    candidates.push({ rawId, members });
    if (rawId) reserved.add(rawId);
  }

  const unavailable = new Set(reserved);
  const usedGroupIds = new Set();
  const usedMembers = new Set();
  const groups = [];
  const allocate = (preferredId) => {
    const id =
      isId(preferredId) && !usedGroupIds.has(preferredId)
        ? preferredId
        : nextGroupId(unavailable);
    usedGroupIds.add(id);
    unavailable.add(id);
    return id;
  };

  for (const candidate of candidates) {
    const remaining = candidate.members.filter((id) => !usedMembers.has(id));
    if (remaining.length === 0) continue;
    const partitions = new Map();
    for (const id of remaining) {
      usedMembers.add(id);
      const roomId = participants[id].roomId;
      if (!partitions.has(roomId)) partitions.set(roomId, []);
      partitions.get(roomId).push(id);
    }
    let first = true;
    for (const members of partitions.values()) {
      groups.push({ id: allocate(first ? candidate.rawId : null), members });
      first = false;
    }
  }

  if (resolvedActive !== null) {
    let activeGroup = groups.find((g) => g.members.includes(resolvedActive));
    if (!activeGroup) {
      activeGroup = { id: allocate(null), members: [resolvedActive] };
      groups.push(activeGroup);
      usedMembers.add(resolvedActive);
    }
    const activeRoom = participants[resolvedActive].roomId;
    for (const id of rosterIds) {
      if (usedMembers.has(id)) continue;
      if (fresh.has(id) && participants[id].roomId === activeRoom) {
        activeGroup.members.push(id);
      } else {
        groups.push({ id: allocate(null), members: [id] });
      }
      usedMembers.add(id);
    }
  }

  return { participants, groups, activeMember: resolvedActive };
}

export function selectMember(state, id) {
  if (!state || !isRecord(state.participants) || !isId(id) || !hasOwn(state.participants, id)) {
    return state;
  }
  const next = cloneState(state);
  next.activeMember = id;
  return next;
}

export function movingMembers(state, memberId = state?.activeMember) {
  const index = findGroupIndex(state, memberId);
  return index === -1 ? [] : state.groups[index].members.slice();
}

export function splitGroup(state, memberIds) {
  if (!Array.isArray(memberIds) || !state || !Array.isArray(state.groups)) return state;
  const selectedSet = new Set();
  for (const id of memberIds) {
    if (!isId(id)) return state;
    selectedSet.add(id);
  }
  if (selectedSet.size === 0) return state;

  let groupIndex = -1;
  for (const id of selectedSet) {
    const index = findGroupIndex(state, id);
    if (index === -1) return state;
    if (groupIndex === -1) groupIndex = index;
    else if (groupIndex !== index) return state;
  }
  const source = state.groups[groupIndex];
  if (!Array.isArray(source?.members) || selectedSet.size >= source.members.length) return state;

  const next = cloneState(state);
  const original = next.groups[groupIndex];
  const moved = original.members.filter((id) => selectedSet.has(id));
  const kept = original.members.filter((id) => !selectedSet.has(id));
  if (moved.length === 0 || kept.length === 0) return state;
  original.members = kept;
  next.groups.push({
    id: nextGroupId(new Set(next.groups.map((g) => g.id))),
    members: moved,
  });
  return next;
}

export function joinGroups(state, memberA, memberB) {
  if (!state || !Array.isArray(state.groups)) return state;
  const indexA = findGroupIndex(state, memberA);
  const indexB = findGroupIndex(state, memberB);
  if (indexA === -1 || indexB === -1 || indexA === indexB) return state;
  const groupA = state.groups[indexA];
  const groupB = state.groups[indexB];
  if (groupA.members.length === 0 || groupB.members.length === 0) return state;
  const roomA = roomForMember(state, groupA.members[0]);
  const roomB = roomForMember(state, groupB.members[0]);
  if (!roomA || roomA !== roomB) return state;

  const next = cloneState(state);
  const merged = next.groups[indexA].members.slice();
  for (const id of next.groups[indexB].members) {
    if (!merged.includes(id)) merged.push(id);
  }
  next.groups[indexA].members = merged;
  next.groups.splice(indexB, 1);
  return next;
}

// Move one portrait, preserving the rest of its old group. No remote joining or
// teleporting: the same room and the same three-metre check as the party API.
export function movePartyMember(state, sourceId, targetId, roomId, maxDistance = 3) {
  if (!isId(roomId) || roomForMember(state, sourceId) !== roomId) return state;
  if (targetId === null) return splitGroup(state, [sourceId]);
  const sourceIndex = findGroupIndex(state, sourceId), targetIndex = findGroupIndex(state, targetId);
  if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex ||
      roomForMember(state, targetId) !== roomId || !isNum(maxDistance) || maxDistance < 0) return state;
  const p = state.participants[sourceId], q = state.participants[targetId];
  if (![p.x, p.z, q.x, q.z].every(isNum) || Math.hypot(p.x-q.x, p.z-q.z) > maxDistance) return state;
  const detached = state.groups[sourceIndex].members.length > 1 ? splitGroup(state, [sourceId]) : state;
  const merged=joinGroups(detached, targetId, sourceId);
  return merged===detached ? state : merged;
}

export function setMemberPose(state, id, pose) {
  if (!state || !isRecord(state.participants) || !isId(id) || !hasOwn(state.participants, id)) {
    return state;
  }
  const nextPose = parsePose(pose);
  if (!nextPose) return state;
  const current = state.participants[id];
  if (!isRecord(current) || nextPose.roomId !== current.roomId) return state;

  const next = cloneState(state);
  setOwn(next.participants, id, nextPose);
  return next;
}

export function relocateGroup(state, memberId, roomId, poses = {}) {
  if (
    !state ||
    !isRecord(state.participants) ||
    !Array.isArray(state.groups) ||
    !isId(memberId) ||
    !isId(roomId)
  ) {
    return state;
  }
  const index = findGroupIndex(state, memberId);
  if (index === -1) return state;
  const overrides = isRecord(poses) ? poses : {};
  const next = cloneState(state);

  for (const id of state.groups[index].members) {
    if (!hasOwn(state.participants, id)) continue;
    const current = state.participants[id];
    if (!isRecord(current)) continue;
    const override = hasOwn(overrides, id) && isRecord(overrides[id]) ? overrides[id] : null;
    const x = override && isNum(override.x) ? override.x : current.x;
    const z = override && isNum(override.z) ? override.z : current.z;
    const facing = override && isNum(override.facing) ? override.facing : current.facing;
    setOwn(next.participants, id, { roomId, x, z, facing });
  }
  return next;
}
