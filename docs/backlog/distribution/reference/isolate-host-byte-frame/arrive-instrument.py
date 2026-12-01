import shutil, os, sys
S, W = sys.argv[1], sys.argv[2]
for name, src, pend in (('arr-new', W+'/packages/isolate-host', 'pendingBytes()'), ('arr-old', S+'/before/packages/isolate-host', 'pendingBytes')):
    d=f'{S}/{name}'; shutil.rmtree(d, ignore_errors=True); shutil.copytree(src+'/dist', d); os.symlink(src+'/node_modules', f'{S}/{name}/node_modules') if not os.path.exists(f'{S}/{name}/node_modules') else None
    s=open(d+'/child.js').read()
    log=f'''
import * as __fs2 from 'node:fs';
setInterval(() => {{ const m = 1048576; __fs2.appendFileSync({d+'/own.log'!r}, `${{Math.round(performance.now())}} ${{((process.memoryUsage.rss() - {pend}) / m).toFixed(1)}} ${{({pend} / m).toFixed(1)}}\\n`); }}, 4);
'''
    open(d+'/child.js','w').write(s+log)
print('ok')
