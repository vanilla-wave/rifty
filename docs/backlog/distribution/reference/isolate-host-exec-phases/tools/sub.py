# sub.py <cmd...>: runs cmd as a child subreaper (PR_SET_CHILD_SUBREAPER) and waits for every descendant,
# so the caller's `time` counts the CPU of all of them (orphaned workers and forked consumers too).
import ctypes, os, sys
ctypes.CDLL(None).prctl(36, 1, 0, 0, 0)
pid = os.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
rc = 0
while True:
    try:
        p, st = os.wait()
    except ChildProcessError:
        break
    if p == pid:
        rc = os.waitstatus_to_exitcode(st)
sys.exit(rc)
