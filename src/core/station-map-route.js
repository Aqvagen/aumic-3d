const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRoomId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function normalizeRooms(rooms) {
  if (rooms === null || typeof rooms !== 'object') return null;

  const roomMap = new Map();

  const addRoom = (id, room) => {
    if (!isRoomId(id) || !isRecord(room)) return false;
    if (!isNonNegativeFinite(room.access)) return false;
    if (hasOwn(room, 'id') && room.id !== id) return false;
    if (roomMap.has(id)) return false;
    roomMap.set(id, room);
    return true;
  };

  if (Array.isArray(rooms)) {
    for (const room of rooms) {
      if (!isRecord(room) || !isRoomId(room.id)) return null;
      if (!addRoom(room.id, room)) return null;
    }
    return roomMap;
  }

  if (rooms instanceof Map) {
    for (const [id, room] of rooms) {
      if (!addRoom(id, room)) return null;
    }
    return roomMap;
  }

  for (const id of Object.keys(rooms)) {
    if (!addRoom(id, rooms[id])) return null;
  }
  return roomMap;
}

function normalizeVisited(visited, roomMap) {
  if (!(visited instanceof Set) && !Array.isArray(visited)) return null;

  const visitedSet = new Set();
  for (const id of visited) {
    if (!isRoomId(id) || !roomMap.has(id)) return null;
    visitedSet.add(id);
  }
  return visitedSet;
}

function readLinkEndpoint(link, roomKey, shortKey) {
  const roomValue = link[roomKey];
  const shortValue = link[shortKey];
  const hasRoomValue = roomValue !== undefined;
  const hasShortValue = shortValue !== undefined;

  if (!hasRoomValue && !hasShortValue) return null;
  // The real station loader keeps door tags in from/to and canonical room ids in fromRoom/toRoom.
  return hasRoomValue ? roomValue : shortValue;
}

function buildAdjacency(links, roomMap) {
  if (!Array.isArray(links)) return null;

  const adjacency = new Map();
  for (const link of links) {
    if (!isRecord(link)) return null;

    const fromRoom = readLinkEndpoint(link, 'fromRoom', 'from');
    const toRoom = readLinkEndpoint(link, 'toRoom', 'to');
    if (!isRoomId(fromRoom) || !isRoomId(toRoom)) return null;
    if (!roomMap.has(fromRoom) || !roomMap.has(toRoom)) return null;
    if (!isNonNegativeFinite(link.access)) return null;

    let edges = adjacency.get(fromRoom);
    if (!edges) {
      edges = [];
      adjacency.set(fromRoom, edges);
    }
    edges.push({ link, toRoom });
  }
  return adjacency;
}

export function findMapRoute(input) {
  try {
    if (!isRecord(input)) return null;

    const {
      from,
      to,
      visited,
      rooms,
      links,
      access,
      isSafeRoom,
      isAllowedLink,
    } = input;

    if (!isRoomId(from) || !isRoomId(to) || from === to) return null;
    if (!isNonNegativeFinite(access)) return null;
    if (typeof isSafeRoom !== 'function') return null;
    if (typeof isAllowedLink !== 'function') return null;

    const roomMap = normalizeRooms(rooms);
    if (!roomMap || !roomMap.has(from) || !roomMap.has(to)) return null;

    const visitedSet = normalizeVisited(visited, roomMap);
    if (!visitedSet || !visitedSet.has(from) || !visitedSet.has(to)) {
      return null;
    }

    const adjacency = buildAdjacency(links, roomMap);
    if (!adjacency) return null;

    const startRoom = roomMap.get(from);
    if (startRoom.access > access) return null;
    if (isSafeRoom(startRoom) !== true) return null;

    const seen = new Set([from]);
    const parent = new Map();
    const queue = [from];
    let head = 0;

    while (head < queue.length) {
      const current = queue[head];
      head += 1;

      const edges = adjacency.get(current);
      if (!edges) continue;

      for (const edge of edges) {
        const next = edge.toRoom;
        if (seen.has(next)) continue;
        if (edge.link.access > access) continue;
        if (isAllowedLink(edge.link) !== true) continue;
        if (!visitedSet.has(next)) continue;

        const nextRoom = roomMap.get(next);
        if (nextRoom.access > access) continue;
        if (isSafeRoom(nextRoom) !== true) continue;

        seen.add(next);
        parent.set(next, { previous: current, link: edge.link });

        if (next === to) {
          const route = [];
          let node = to;
          while (node !== from) {
            const step = parent.get(node);
            if (!step) return null;
            route.push(step.link);
            node = step.previous;
          }
          route.reverse();
          return route;
        }

        queue.push(next);
      }
    }

    return null;
  } catch {
    return null;
  }
}
