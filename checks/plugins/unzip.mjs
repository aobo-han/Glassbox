import {execFileSync} from 'node:child_process';

// Unpack only regular files into a fresh test directory. Check names before
// extraction so an unsafe path cannot quietly become a different package.
export function unzip(archive,directory){
  execFileSync(process.platform==='win32'?'python':'python3',['-I','-c',String.raw`
import ntpath, sys, stat, zipfile
from pathlib import Path, PureWindowsPath

reserved = getattr(ntpath, 'isreserved', lambda p: PureWindowsPath(p).is_reserved())
target = Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
if target.is_symlink() or any(target.iterdir()):
    raise ValueError('Expected an empty test directory')
with zipfile.ZipFile(sys.argv[1]) as z:
    seen = set()
    if sum(i.file_size for i in z.infolist()) > 256 * 1024 * 1024:
        raise ValueError('Unexpected package size')
    for entry in z.infolist():
        name = entry.orig_filename.removesuffix('/')
        parts = name.split('/')
        kind = stat.S_IFMT(entry.external_attr >> 16)
        if (kind not in (0, stat.S_IFREG, stat.S_IFDIR) or name.casefold() in seen
                or any(c in name for c in '\\:\0<>"|?*')
                or any(not p or p.endswith(('.', ' ')) or reserved(p) for p in parts)):
            raise ValueError('Unexpected ZIP entry: ' + repr(name))
        seen.add(name.casefold())
    z.extractall(target)
`,archive,directory],{windowsHide:true,timeout:30000});
}
