const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function normalizeId(value) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function normalizeIdList(value) {
  const result = [];
  const seen = new Set();
  if (!Array.isArray(value)) return result;

  for (const item of value) {
    const id = normalizeId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }

  return result;
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === "object") {
    const clone = {};
    for (const key of Object.keys(value)) {
      Object.defineProperty(clone, key, {
        value: cloneValue(value[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return clone;
  }
  return value;
}

export function makeMapState(raw) {
  const input =
    raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const visited = normalizeIdList(input.visited);
  const known = normalizeIdList(input.known);
  const seenKnown = new Set(known);

  for (const id of visited) {
    if (seenKnown.has(id)) continue;
    seenKnown.add(id);
    known.push(id);
  }

  return {
    known,
    visited,
    sources: normalizeIdList(input.sources),
  };
}

export function grantMap(state, source, catalog) {
  const next = makeMapState(state);
  const sourceId = normalizeId(source);

  if (
    !sourceId ||
    !catalog ||
    typeof catalog !== "object" ||
    Array.isArray(catalog) ||
    !hasOwn(catalog, sourceId)
  ) {
    return next;
  }

  const known = next.known.slice();
  const seenKnown = new Set(known);

  for (const id of normalizeIdList(catalog[sourceId])) {
    if (seenKnown.has(id)) continue;
    seenKnown.add(id);
    known.push(id);
  }

  const sources = next.sources.slice();
  if (!sources.includes(sourceId)) sources.push(sourceId);

  return {
    known,
    visited: next.visited,
    sources,
  };
}

export function visitRoom(state, roomId, eligibleRoomIds) {
  const next = makeMapState(state);
  const id = normalizeId(roomId);
  if (!id) return next;

  let eligible = false;
  if (
    eligibleRoomIds != null &&
    typeof eligibleRoomIds !== "string" &&
    typeof eligibleRoomIds[Symbol.iterator] === "function"
  ) {
    for (const candidate of eligibleRoomIds) {
      if (normalizeId(candidate) === id) {
        eligible = true;
        break;
      }
    }
  }

  if (!eligible) return next;

  const known = next.known.slice();
  const visited = next.visited.slice();
  if (!known.includes(id)) known.push(id);
  if (!visited.includes(id)) visited.push(id);

  return {
    known,
    visited,
    sources: next.sources,
  };
}

export function mapRoomStatus(state, roomId) {
  const id = normalizeId(roomId);
  if (!id) return "unknown";

  const normalized = makeMapState(state);
  if (normalized.visited.includes(id)) return "visited";
  if (normalized.known.includes(id)) return "known";
  return "unknown";
}

export function visibleMap(state, rooms, links) {
  const normalized = makeMapState(state);
  const known = new Set(normalized.known);
  const visibleRooms = [];
  const visibleIds = new Set();

  if (Array.isArray(rooms)) {
    for (const room of rooms) {
      if (!room || typeof room !== "object" || Array.isArray(room)) continue;
      const id = normalizeId(room.id);
      if (!id || !known.has(id) || visibleIds.has(id)) continue;
      visibleIds.add(id);
      visibleRooms.push(cloneValue(room));
    }
  }

  const visibleLinks = [];
  if (Array.isArray(links)) {
    for (const link of links) {
      if (!link || typeof link !== "object" || Array.isArray(link)) continue;
      const fromRoom = normalizeId(link.fromRoom);
      const toRoom = normalizeId(link.toRoom);
      if (
        !fromRoom ||
        !toRoom ||
        !visibleIds.has(fromRoom) ||
        !visibleIds.has(toRoom)
      ) {
        continue;
      }
      visibleLinks.push({ fromRoom, toRoom });
    }
  }

  return { rooms: visibleRooms, links: visibleLinks };
}
