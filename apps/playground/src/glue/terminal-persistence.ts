import {
  type TerminalHistoryFs,
  type TerminalHistoryRecord,
  type TerminalHistoryVfs,
  loadTerminalHistory,
  loadTerminalHistoryAsync,
  saveTerminalHistory,
  saveTerminalHistoryAsync,
} from '@riftydev/terminal/history';
import {
  type TerminalState,
  type TerminalStateFs,
  type TerminalStateVfs,
  loadTerminalState,
  loadTerminalStateAsync,
  saveTerminalState,
  saveTerminalStateAsync,
} from '@riftydev/terminal/state';
import { OpfsVfs, syncMirror } from '@riftydev/vfs';

export interface ProjectTerminalPersistenceState {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface TerminalPersistence {
  readonly backend: 'opfs' | 'memory';
  readonly initialHistory: readonly TerminalHistoryRecord[];
  readonly initialState: ProjectTerminalPersistenceState;
  readonly initialStateSource: 'legacy-absolute' | 'project-rooted';
  saveHistory(records: readonly TerminalHistoryRecord[]): Promise<void>;
  saveState(state: ProjectTerminalPersistenceState): Promise<void>;
}

type TerminalWorkspaceFs = TerminalHistoryFs & TerminalStateFs;
type InitialTerminalState = Pick<TerminalPersistence, 'initialState' | 'initialStateSource'>;

const PROJECT_ROOTED_TERMINAL_STATE_PATH = '/workspace/.rifty/project-terminal-state.json';

export interface TerminalPersistenceDeps {
  createOpfs?: () => Promise<TerminalHistoryVfs & TerminalStateVfs>;
  syncFs?: () => TerminalWorkspaceFs;
}

async function createOpfsStore(): Promise<TerminalHistoryVfs & TerminalStateVfs> {
  const opfs = new OpfsVfs();
  await opfs.init();
  return opfs;
}

/**
 * Serialize fire-and-forget writes onto a tail promise so they apply in call
 * order. The page saves history/state best-effort (`void saveHistory(...)`) on
 * every command; without ordering, OPFS I/O load from the co-resident owner
 * (owner OPFS persistence, ADR-0148) can land an earlier full-array write AFTER a later one, dropping
 * the most recent command. Each persistence instance gets one queue so history
 * and state writes (sharing the `.rifty/` dir) never race each other either.
 */
function createWriteQueue(): (task: () => Promise<void>) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.catch(() => {});
    return run;
  };
}

function projectTerminalState(state: TerminalState): ProjectTerminalPersistenceState {
  return Object.freeze({ cwd: state.cwd, env: Object.freeze({ ...state.env }) });
}

function storedTerminalState(state: ProjectTerminalPersistenceState): TerminalState {
  return { cwd: state.cwd, env: { ...state.env } };
}

async function loadInitialStateAsync(
  store: TerminalStateVfs,
  legacyDefaultCwd: string,
): Promise<InitialTerminalState> {
  let raw: Uint8Array | string;
  try {
    raw = await store.readFile(PROJECT_ROOTED_TERMINAL_STATE_PATH);
  } catch {
    return {
      initialState: projectTerminalState(await loadTerminalStateAsync(store, legacyDefaultCwd)),
      initialStateSource: 'legacy-absolute',
    };
  }
  const singleReadStore: TerminalStateVfs = {
    readFile: async () => raw,
    writeFile: (path, data) => store.writeFile(path, data),
    mkdir: (path, options) => store.mkdir(path, options),
  };
  return {
    initialState: projectTerminalState(
      await loadTerminalStateAsync(singleReadStore, '/', PROJECT_ROOTED_TERMINAL_STATE_PATH),
    ),
    initialStateSource: 'project-rooted',
  };
}

function loadInitialState(store: TerminalStateFs, legacyDefaultCwd: string): InitialTerminalState {
  if (!store.existsSync(PROJECT_ROOTED_TERMINAL_STATE_PATH)) {
    return {
      initialState: projectTerminalState(loadTerminalState(store, legacyDefaultCwd)),
      initialStateSource: 'legacy-absolute',
    };
  }
  return {
    initialState: projectTerminalState(
      loadTerminalState(store, '/', PROJECT_ROOTED_TERMINAL_STATE_PATH),
    ),
    initialStateSource: 'project-rooted',
  };
}

export async function createTerminalPersistence(
  defaultCwd: string,
  deps: TerminalPersistenceDeps = {},
): Promise<TerminalPersistence> {
  const enqueue = createWriteQueue();
  try {
    const opfs = await (deps.createOpfs ?? createOpfsStore)();
    const [initial, initialHistory] = await Promise.all([
      loadInitialStateAsync(opfs, defaultCwd),
      loadTerminalHistoryAsync(opfs),
    ]);
    return {
      backend: 'opfs',
      initialHistory,
      ...initial,
      saveHistory: (records) => enqueue(() => saveTerminalHistoryAsync(opfs, records)),
      saveState: (state) =>
        enqueue(() =>
          saveTerminalStateAsync(
            opfs,
            storedTerminalState(state),
            PROJECT_ROOTED_TERMINAL_STATE_PATH,
          ),
        ),
    };
  } catch {
    // OPFS unavailable → degraded, session-local history only. The page holds no
    // authoritative store (single store owner; the page reads through ports), so
    // this reads the empty lazy-default mirror;
    // nothing persists across reload (honestly reported as `backend: 'memory'`).
    const workspaceFs = (deps.syncFs ?? syncMirror)();
    const initial = loadInitialState(workspaceFs, defaultCwd);
    return {
      backend: 'memory',
      initialHistory: loadTerminalHistory(workspaceFs),
      ...initial,
      saveHistory: (records) => enqueue(async () => saveTerminalHistory(workspaceFs, records)),
      saveState: (state) =>
        enqueue(async () =>
          saveTerminalState(
            workspaceFs,
            storedTerminalState(state),
            PROJECT_ROOTED_TERMINAL_STATE_PATH,
          ),
        ),
    };
  }
}
