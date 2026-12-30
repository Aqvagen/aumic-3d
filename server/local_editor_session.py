"""Ephemeral localhost editor credential handoff, never under the served project."""
import json, os, re, subprocess, tempfile
from pathlib import Path

PROBE = "/api/editor-session-check"
TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{20,80}\Z")

def private_path(project, port):
    base = Path(os.environ["LOCALAPPDATA"]) if os.name == "nt" else Path.home()/".local/state"
    directory = (base/"AU-MIC"/"editor-sessions").resolve()
    project = Path(project).resolve()
    if directory.is_relative_to(project) or directory.is_relative_to(project.parent/"r7-producer-lab"):
        raise ValueError("Credential handoff must be outside served workspace")
    return directory/f"localhost-{int(port)}.json"

def secure_directory(directory):
    directory.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        directory.chmod(0o700)
        if directory.stat().st_uid != os.getuid(): raise PermissionError("Wrong credential directory owner")
        return
    # LocalAppData may inherit extra sandbox group read access. Replace its child DACL
    # before any credential is written; retain only the current user, SYSTEM, admins.
    script = r'''
$ErrorActionPreference = 'Stop'
$p=$env:AUMIC_SESSION_DIR
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$ids=@($user,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
$acl=[System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($user)
$acl.SetAccessRuleProtection($true,$false)
foreach($sid in $ids){
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
}
$dir=[System.IO.DirectoryInfo]::new($p)
$dir.SetAccessControl($acl)
$actual=$dir.GetAccessControl()
$allowed=@($ids | ForEach-Object {$_.Value})
$rules=@($actual.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
if(-not $actual.AreAccessRulesProtected -or $rules.Count -ne 3 -or @($rules | Where-Object {$_.IdentityReference.Value -notin $allowed -or $_.AccessControlType -ne 'Allow'}).Count){throw 'Credential folder ACL verification failed'}
'''
    env=dict(os.environ,AUMIC_SESSION_DIR=str(directory))
    subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",script],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=10,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))

def publish(project, host, port, token):
    if host != "127.0.0.1": return None
    if not TOKEN_RE.fullmatch(token): raise ValueError("Invalid session credential")
    import psutil
    path=private_path(project,port)
    secure_directory(path.parent)
    record=dict(version=1,project=str(Path(project).resolve()),host=host,port=port,pid=os.getpid(),created=psutil.Process().create_time(),token=token)
    fd,tmp=tempfile.mkstemp(prefix=".session-",dir=path.parent)
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as f: json.dump(record,f)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
    return path

def remove(path, token):
    if path is None: return
    try:
        data=json.loads(path.read_text(encoding="utf8"))
        if data.get("pid")==os.getpid() and data.get("token")==token:path.unlink()
    except (OSError,ValueError):pass

def verified_record(record, project, port, process, probe):
    # A stale PID or reused port is not enough; require correct process creation,
    # exact project/argv/cwd, a localhost listener and an authenticated harmless GET.
    try:
        project=Path(project).resolve()
        if record.get("version")!=1 or record.get("host")!="127.0.0.1" or record.get("port")!=port or Path(record["project"]).resolve()!=project:return None
        token=record["token"]
        if not isinstance(token,str) or not TOKEN_RE.fullmatch(token):return None
        pid=record["pid"]
        if not isinstance(pid,int) or isinstance(pid,bool) or pid<=0:return None
        p=process(pid)
        if abs(p.create_time()-float(record["created"]))>.05 or Path(p.cwd()).resolve()!=project:return None
        argv=p.cmdline()
        if "--lan" in argv or not any((project/a).resolve()==project/"serve.py" for a in argv[1:] if isinstance(a,str) and a.lower().endswith("serve.py")):return None
        if not any(c.status=="LISTEN" and c.laddr and c.laddr.ip=="127.0.0.1" and c.laddr.port==port for c in p.net_connections(kind="tcp")):return None
        if not probe(token):return None
        return record
    except (OSError,ValueError,KeyError,TypeError):return None

def read_verified(project,port):
    import psutil, http.client
    def probe(token):
        c=http.client.HTTPConnection("127.0.0.1",port,timeout=.5)
        try:
            c.request("GET",PROBE,headers={"X-Aumic-Token":token,"Accept":"application/json"})
            r=c.getresponse();return r.status==200 and json.loads(r.read(128))=={"ok":True}
        except (OSError,ValueError,http.client.HTTPException):return False
        finally:c.close()
    try:
        path=private_path(project,port)
        if path.stat().st_size>4096:return None
        return verified_record(json.loads(path.read_text(encoding="utf8")),project,port,psutil.Process,probe)
    except (OSError,ValueError,KeyError,psutil.Error):return None
