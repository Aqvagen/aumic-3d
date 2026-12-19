"""GLB-модели: габарит, клипы анимаций, список файлов папки props.

Здесь только чтение фиксированной папки моделей и чистый разбор GLB-контейнера:
имя файла приходит из запроса, поэтому всегда проверяется маской до файловой
системы (anim_name).
"""
import json
import os
import struct

from .config import (ANIM_NAME, GLB_CHUNK_HEADER_BYTES, GLB_CHUNK_JSON, GLB_HEADER_BYTES,
                     GLB_MAGIC, GLB_SIZE_ROUND, MAT3_IDENTITY, MODELS_DIR, MODELS_MAX_COUNT,
                     MODELS_REL, MODELS_SUFFIX)

# Габарит модели: кэш «путь + размер файла → size либо None». Модель правят на
# диске, размер файла при этом меняется, поэтому устаревший габарит не живёт:
# кэш нужен лишь затем, чтобы /__models не разбирал все GLB на каждый запрос.
GLB_SIZE_CACHE = {}


def model_files():
    """Все .glb под MODELS_DIR: [(папки от корня, имя файла, полный путь)]."""
    found = []
    for dirpath, dirnames, filenames in os.walk(MODELS_DIR):
        dirnames.sort()
        rel = os.path.relpath(dirpath, MODELS_DIR)
        parts = () if rel == "." else tuple(rel.split(os.sep))
        for name in sorted(filenames):
            if not name.lower().endswith(MODELS_SUFFIX):
                continue
            full = os.path.join(dirpath, name)
            if not os.path.isfile(full):
                continue
            if len(found) >= MODELS_MAX_COUNT:
                return found
            found.append((parts, name, full))
    return found


def model_entry(parts, name, full):
    """Один файл списка: имя, путь для room.json, байты и габарит (может быть None)."""
    try:
        bytes_total = os.path.getsize(full)
    except OSError:
        bytes_total = 0
    return {
        "name": name,
        "url": MODELS_REL + "/" + "/".join(parts + (name,)),
        "bytes": bytes_total,
        "size": glb_size(full),
    }


def model_tree(entries, name):
    """Папка дерева моделей: { name, files, folders } — вложенность той же формой."""
    files = [item for parts, item in entries if not parts]
    groups = {}
    for parts, item in entries:
        if parts:
            groups.setdefault(parts[0], []).append((parts[1:], item))
    return {
        "name": name,
        "files": files,
        "folders": [model_tree(groups[key], key) for key in sorted(groups)],
    }


def list_model_folders(entries):
    """Дерево папок для /__models: [{ name, files, folders }]."""
    root = model_tree(entries, "")
    return [{"name": "", "files": root["files"], "folders": []}] + root["folders"]


def model_entries():
    """Все модели папки как пары (папки от корня, запись): один обход на /__models."""
    return [(parts, model_entry(parts, name, full))
            for parts, name, full in model_files()]


def anim_name(raw):
    """Имя модели для /__glb_animations: [A-Za-z0-9_.-]+.glb, иначе ValueError."""
    if not isinstance(raw, str):
        raise ValueError("file: имя модели должно быть строкой")
    name = raw.strip()
    if not ANIM_NAME.match(name):
        raise ValueError("file: имя по маске [A-Za-z0-9_.-]+.glb")
    return name


def read_glb_json(path):
    """JSON-чанк GLB-контейнера как словарь.

    Заголовок 12 байт (магия, версия, длина), затем чанки «длина, тип, данные».
    Берётся первый чанк типа JSON, прочие (BIN) пропускаются по заявленной
    длине. Файл не в формате GLB — ValueError, а не догадка.
    """
    with open(path, "rb") as f:
        head = f.read(GLB_HEADER_BYTES)
        if len(head) < GLB_HEADER_BYTES:
            raise ValueError("файл короче заголовка GLB")
        magic, _version, _length = struct.unpack("<III", head)
        if magic != GLB_MAGIC:
            raise ValueError("это не GLB: магия %08x" % magic)
        while True:
            chunk_head = f.read(GLB_CHUNK_HEADER_BYTES)
            if len(chunk_head) < GLB_CHUNK_HEADER_BYTES:
                raise ValueError("в GLB нет чанка JSON")
            length, kind = struct.unpack("<II", chunk_head)
            if kind == GLB_CHUNK_JSON:
                data = f.read(length)
                if len(data) < length:
                    raise ValueError("чанк JSON короче заявленной длины")
                return json.loads(data.decode("utf-8"))
            f.seek(length, os.SEEK_CUR)


def _mat3_mul(a, b):
    """Произведение матриц 3×3, заданных строками."""
    return tuple(
        tuple(a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j] for j in range(3))
        for i in range(3)
    )


def _mat3_vec(m, v):
    """Матрица 3×3 на вектор."""
    return (m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2])


def _quat_mat3(q):
    """Кватернион glTF (x, y, z, w) → матрица поворота 3×3."""
    x, y, z, w = q
    return (
        (1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)),
        (2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)),
        (2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)),
    )


def _vec3(raw, default):
    """Первые три числа списка как кортеж; не три числа — default."""
    if not isinstance(raw, list) or len(raw) < 3:
        return default
    out = []
    for value in raw[:3]:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
            return default
        out.append(float(value))
    return tuple(out)


def _node_local(node):
    """Локальная трансформация узла glTF: (матрица 3×3, сдвиг)."""
    if not isinstance(node, dict):
        return (MAT3_IDENTITY, (0.0, 0.0, 0.0))
    raw = node.get("matrix")
    if isinstance(raw, list) and len(raw) >= 16:
        vals = [float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0
                for v in raw[:16]]
        # glTF хранит матрицу по столбцам: элемент (строка i, столбец j) = m[j * 4 + i].
        m = tuple(tuple(vals[j * 4 + i] for j in range(3)) for i in range(3))
        return (m, (vals[12], vals[13], vals[14]))
    scale = _vec3(node.get("scale"), (1.0, 1.0, 1.0))
    trans = _vec3(node.get("translation"), (0.0, 0.0, 0.0))
    m = MAT3_IDENTITY
    rot = node.get("rotation")
    if isinstance(rot, list) and len(rot) >= 4 \
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in rot[:4]):
        m = _quat_mat3([float(v) for v in rot[:4]])
    m = tuple(tuple(m[i][j] * scale[j] for j in range(3)) for i in range(3))
    return (m, trans)


def _glb_reachable(gltf, nodes):
    """Номера узлов, достижимых из сцен: осиротевшие узлы в кадр не входят."""
    scenes = gltf.get("scenes")
    roots = []
    if isinstance(scenes, list) and scenes:
        index = gltf.get("scene")
        chosen = [index] if isinstance(index, int) and not isinstance(index, bool) \
            and 0 <= index < len(scenes) else range(len(scenes))
        for i in chosen:
            scene = scenes[i]
            if isinstance(scene, dict) and isinstance(scene.get("nodes"), list):
                roots.extend(n for n in scene["nodes"] if isinstance(n, int))
    else:
        # Сцен нет — считаем, что выставлены все узлы.
        return set(range(len(nodes)))
    seen = set()
    queue = list(roots)
    while queue:
        i = queue.pop()
        if i in seen or not 0 <= i < len(nodes) or not isinstance(nodes[i], dict):
            continue
        seen.add(i)
        children = nodes[i].get("children")
        if isinstance(children, list):
            queue.extend(c for c in children if isinstance(c, int))
    return seen


def _glb_node_world(gltf, nodes):
    """Мировые трансформации узлов: {номер: (матрица, сдвиг)}."""
    parents = {}
    for i, node in enumerate(nodes):
        children = node.get("children") if isinstance(node, dict) else None
        if not isinstance(children, list):
            continue
        for child in children:
            if isinstance(child, int) and not isinstance(child, bool) \
                    and 0 <= child < len(nodes) and child not in parents:
                parents[child] = i
    memo = {}

    def world(index, depth=0):
        if index in memo:
            return memo[index]
        if depth > len(nodes):
            return (MAT3_IDENTITY, (0.0, 0.0, 0.0))
        local = _node_local(nodes[index])
        parent = parents.get(index)
        if parent is None or parent == index:
            memo[index] = local
            return local
        parent_matrix, parent_trans = world(parent, depth + 1)
        out = (_mat3_mul(parent_matrix, local[0]),
               tuple(_mat3_vec(parent_matrix, local[1])[k] + parent_trans[k] for k in range(3)))
        memo[index] = out
        return out

    return {i: world(i) for i in range(len(nodes))}


def _glb_bounds(gltf):
    """Минимум и максимум модели в метрах: ((x, y, z), (x, y, z)) либо None."""
    accessors = gltf.get("accessors")
    meshes = gltf.get("meshes")
    if not isinstance(accessors, list) or not isinstance(meshes, list):
        return None
    nodes = gltf.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        # Модель без узлов: единственный меш считается выставленным в начале координат.
        nodes = [{"mesh": 0}]
    reachable = _glb_reachable(gltf, nodes)
    worlds = _glb_node_world(gltf, nodes)
    lo = None
    hi = None
    for index in sorted(reachable):
        node = nodes[index]
        if not isinstance(node, dict):
            continue
        mesh_index = node.get("mesh")
        if isinstance(mesh_index, bool) or not isinstance(mesh_index, int) \
                or not 0 <= mesh_index < len(meshes):
            continue
        mesh = meshes[mesh_index]
        if not isinstance(mesh, dict):
            continue
        primitives = mesh.get("primitives")
        if not isinstance(primitives, list):
            continue
        matrix, trans = worlds.get(index, (MAT3_IDENTITY, (0.0, 0.0, 0.0)))
        for primitive in primitives:
            attributes = primitive.get("attributes") if isinstance(primitive, dict) else None
            if not isinstance(attributes, dict):
                continue
            pos = attributes.get("POSITION")
            if isinstance(pos, bool) or not isinstance(pos, int) \
                    or not 0 <= pos < len(accessors):
                continue
            accessor = accessors[pos]
            if not isinstance(accessor, dict):
                continue
            amin = _vec3(accessor.get("min"), None)
            amax = _vec3(accessor.get("max"), None)
            if amin is None or amax is None:
                continue
            for x in (amin[0], amax[0]):
                for y in (amin[1], amax[1]):
                    for z in (amin[2], amax[2]):
                        point = _mat3_vec(matrix, (x, y, z))
                        point = tuple(point[k] + trans[k] for k in range(3))
                        lo = point if lo is None else tuple(min(lo[k], point[k]) for k in range(3))
                        hi = point if hi is None else tuple(max(hi[k], point[k]) for k in range(3))
    if lo is None or hi is None:
        return None
    return lo, hi


def glb_size(path):
    """Габарит модели из GLB: { w, h, d } в метрах либо None.

    Кэш по абсолютному пути и размеру файла: правка модели меняет размер файла
    и сбрасывает устаревший габарит. Битый файл тоже кэшируется: не
    перечитывается на каждый запрос.
    """
    try:
        key = (os.path.abspath(path), os.path.getsize(path))
    except OSError:
        return None
    if key in GLB_SIZE_CACHE:
        return GLB_SIZE_CACHE[key]
    size = None
    try:
        gltf = read_glb_json(path)
        box = _glb_bounds(gltf) if isinstance(gltf, dict) else None
        if box is not None:
            lo, hi = box
            size = {
                "w": round(hi[0] - lo[0], GLB_SIZE_ROUND),
                "h": round(hi[1] - lo[1], GLB_SIZE_ROUND),
                "d": round(hi[2] - lo[2], GLB_SIZE_ROUND),
            }
    except (OSError, ValueError, TypeError, KeyError, IndexError, RecursionError):
        size = None
    GLB_SIZE_CACHE[key] = size
    return size


def clip_duration(gltf, anim):
    """Длительность клипа: максимум max[0] по accessors входов каналов."""
    accessors = gltf.get("accessors")
    samplers = anim.get("samplers")
    channels = anim.get("channels")
    if not isinstance(accessors, list) or not isinstance(samplers, list) \
            or not isinstance(channels, list):
        return None
    best = None
    for channel in channels:
        if not isinstance(channel, dict):
            continue
        sampler_index = channel.get("sampler")
        if not isinstance(sampler_index, int) or not 0 <= sampler_index < len(samplers):
            continue
        sampler = samplers[sampler_index]
        if not isinstance(sampler, dict):
            continue
        accessor_index = sampler.get("input")
        if not isinstance(accessor_index, int) or not 0 <= accessor_index < len(accessors):
            continue
        accessor = accessors[accessor_index]
        if not isinstance(accessor, dict):
            continue
        bounds = accessor.get("max")
        if not isinstance(bounds, list) or not bounds:
            continue
        value = bounds[0]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
            continue
        best = value if best is None else max(best, value)
    return best


def model_animations(name):
    """Клипы модели: [{"name", "duration", "channels"}]. Имя уже проверено anim_name."""
    gltf = read_glb_json(os.path.join(MODELS_DIR, name))
    if not isinstance(gltf, dict):
        raise ValueError("JSON-чанк GLB — не объект")
    animations = gltf.get("animations")
    if not isinstance(animations, list):
        return []
    clips = []
    for anim in animations:
        if not isinstance(anim, dict):
            continue
        raw_name = anim.get("name")
        channels = anim.get("channels")
        clips.append({
            "name": raw_name if isinstance(raw_name, str) else "",
            "duration": clip_duration(gltf, anim),
            "channels": len(channels) if isinstance(channels, list) else 0,
        })
    return clips
