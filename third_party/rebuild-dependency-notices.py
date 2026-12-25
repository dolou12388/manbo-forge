"""Collect textual notices from local, directly declared runtime dependencies and their installed dependencies.
Run from a clean checkout after the project-authorized locked install:
  python third_party/rebuild-dependency-notices.py --root . --out <new-empty-temp-dir>
This generates a conservative installed closure, NOT an SBOM of a compiled binary. No network access is used.
"""
from pathlib import Path
import argparse,collections,json,re,hashlib
def linked(p): return p.is_symlink() or getattr(p,'is_junction',lambda:False)()
parser=argparse.ArgumentParser()
parser.add_argument('--root',required=True,type=Path)
parser.add_argument('--out',required=True,type=Path)
args=parser.parse_args()
root=args.root.resolve(strict=True)
out=args.out.absolute()
if out.exists() or any(linked(p) for p in (out,*out.parents)): raise SystemExit('Output must be fresh and not a link.')
rootmeta=json.loads((root/'package.json').read_text(encoding='utf-8-sig'))
if rootmeta.get('name')!='manbo-agent':raise SystemExit('Wrong project root.')
out.mkdir(parents=True)
base=root/'node_modules'
if not base.is_dir():raise SystemExit('Run a locked install before collection.')
def resolve(name,start):
 if not re.fullmatch(r'(?:@[a-z0-9~._-]+/)?[a-z0-9~._-]+',name,flags=re.I):return None
 for up in (start,*start.parents):
  if not up.is_relative_to(root):break
  if up.name=='node_modules':continue
  p=up/'node_modules'/name
  if p.is_dir() and not linked(p) and not any(linked(q) for q in (p,*[q for q in p.parents if q.is_relative_to(root)])) and (p/'package.json').is_file():return p
 return None
q=collections.deque((n,root,'required') for n in sorted(rootmeta['dependencies']))
seen=set(); deps={}; texts={}; unresolved=set(); optional=set()
while q:
 name,folder,kind=q.popleft(); p=resolve(name,folder)
 if not p:
  (optional if kind!='required' else unresolved).add(name); continue
 if p in seen:continue
 seen.add(p)
 d=json.loads((p/'package.json').read_text(encoding='utf-8-sig'))
 if d.get('name')!=name:raise ValueError('Unexpected package identity')
 identity=f'{name}@{d["version"]}'; l=d.get('license','NOASSERTION')
 record=deps.setdefault(identity,{'license_from_manifest':l,'notice_files':[]})
 for f in sorted(p.iterdir(),key=lambda x:x.name):
  if not f.is_file() or linked(f):continue
  if not re.match(r'(?i)^(?:licenses?|licences?|copying|copyright|notice|third[-_]?party[-_]?notice(?:text)?|patents|authors|ffmpeg-source)(?:$|[._-])',f.name):continue
  if f.suffix.lower() not in ('','.md','.txt','.html','.rst') or f.stat().st_size>12000000:continue
  dat=f.read_bytes()
  if b'\x00' in dat[:4096]:continue
  h=hashlib.sha256(dat).hexdigest()
  if h not in texts:
   try: txt=dat.decode('utf-8-sig')
   except UnicodeDecodeError:txt=dat.decode('latin-1')
   texts[h]=(txt,f.name)
  note={'source_file':f.name,'original_sha256':h}
  if note not in record['notice_files']:record['notice_files'].append(note)
 for n in sorted(d.get('dependencies',{})):q.append((n,p,'optional' if n in d.get('optionalDependencies',{}) else 'required'))
 for n in sorted(d.get('optionalDependencies',{})):q.append((n,p,'optional'))
 for n in sorted(d.get('peerDependencies',{})):q.append((n,p,'peer'))
textout=[]
for h,(txt,fn) in sorted(texts.items()):
 textout.append(f'--- Original file SHA-256: {h} ({fn}) ---\n{txt.rstrip()}\n')
(out/'notices.txt').write_text('\n'.join(textout),encoding='utf-8')
index={'scope':'Over-approximation of installed npm dependency closure reachable from direct runtime dependencies; not a shipped-binary SBOM. Original notice text decoded as text; use the source-file checksum for lookup. Missing package notice files are not license approvals.','packages':dict(sorted(deps.items())),'not_installed_required_references':sorted(unresolved),'not_installed_optional_or_peer_references':sorted(optional),'packages_without_package_local_notice_file':sorted(n for n,rec in deps.items() if not rec['notice_files'])}
(out/'index.json').write_text(json.dumps(index,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(f'{len(deps)} package versions, {len(texts)} distinct notice texts, {len(unresolved)} required refs not found, {len(index["packages_without_package_local_notice_file"])} without package-local text.')

