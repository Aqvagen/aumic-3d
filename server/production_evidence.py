"""Read-only legacy evidence alias for local developer HTTP service.
Legacy mode has no behavior change. No production state/raw provider logs served as aliases.
"""
from pathlib import Path
from urllib.parse import urlsplit,unquote
import sys,posixpath
ROOT=Path(__file__).resolve().parents[1]
if str(ROOT/'tools') not in sys.path:sys.path.insert(0,str(ROOT/'tools'))
from production_paths import project_paths
# Read migration mode at service startup. Actual category cutover is coordinated
# with explicit restart; receipt rows may grow atomically without another restart.
MODE=project_paths(ROOT).config['mode']
def evidence_alias(raw_url,root=ROOT,mode=MODE):
    if mode!='cutover':return False,None
    raw=urlsplit(raw_url).path;decoded=unquote(raw)
    normal=posixpath.normpath('/'+decoded.replace(chr(92),'/').lstrip('/'))
    if normal=='/production' or normal.startswith('/production/'):
        # Block direct and traversal-normalized paths to migrated private state.
        return True,None
    if not (decoded.startswith('/docs/') or normal.startswith('/docs/')):return False,None
    if chr(92) in decoded or '..' in decoded.split('/'):return True,None
    try:
        paths=project_paths(root)
        row=paths.rows.get(decoded.lstrip('/'))
        # State and provider diagnostic logs must not fall back to raw static serving
        # once cutover mode is active, even while receipts remain in legacy folders.
        if row and (row['category']=='production-state' or (row['category']=='evidence' and not row.get('httpLegacyRead'))):return True,None
        if decoded.lower().startswith('/docs/producer-') and decoded.lower().endswith(('.log','.jsonl','.lock')):return True,None
        path=paths.http_alias(raw_url)
    except (OSError,ValueError,PermissionError,RuntimeError,KeyError):return True,None
    return (True,path) if path is not None else (False,None)
