// 全局应用状态
import { create } from 'zustand';
import type {
  AniloxRoller,
  ApprovalRecord,
  CompensationCurve,
  CurveSet,
  Job,
  PlateMaterial,
  ScreenParams,
  SeparationSetup,
} from '../types';
import { DEFAULT_INKS } from '../artwork/artwork';
import { DEFAULT_LPI, DEFAULT_SCREEN_ANGLES, SEED_ANILOX, SEED_PLATES } from '../data/seed';
import {
  deleteArtworkBlobs,
  deleteItem,
  getAll,
  getApprovalsByJob,
  getCurvesBySet,
  getCurveSetsByJob,
  getItem,
  putItem,
  saveArtworkBlob,
} from '../db/repository';

export type PageId = 'jobs' | 'materials' | 'screen' | 'proof' | 'curves' | 'approval';

function defaultScreen(inkId: string): ScreenParams {
  return {
    mode: 'AM',
    shape: 'round',
    lpi: DEFAULT_LPI,
    angleDeg: DEFAULT_SCREEN_ANGLES[inkId] ?? 30,
    fmSpotSizeUm: 20,
  };
}

export function buildDefaultJob(name = '新建柔版作业'): Job {
  const now = Date.now();
  return {
    id: `job-${now.toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}`,
    name,
    createdAt: now,
    updatedAt: now,
    widthMm: 420,
    heightMm: 297,
    sourceName: '',
    inks: DEFAULT_INKS.map((i) => ({ ...i })),
    separations: DEFAULT_INKS.map<SeparationSetup>((ink) => ({
      inkId: ink.id,
      enabled: true,
      screen: defaultScreen(ink.id),
      regOffsetMm: [0, 0],
    })),
    process: {
      plateId: SEED_PLATES[1].id,
      aniloxId: SEED_ANILOX[1].id,
      printingPressureN: 300,
      pressSpeedMpm: 120,
      inkViscosityS: 18,
      substrate: 'whiteFilm',
      substrateTint: [0.93, 0.93, 0.91],
      trapMm: 0.15,
    },
  };
}

interface AppState {
  page: PageId;
  engineMode: 'gpu' | 'cpu' | 'init';
  jobs: Job[];
  currentJobId: string | null;
  plates: PlateMaterial[];
  anilox: AniloxRoller[];
  curveSets: CurveSet[];
  curves: CompensationCurve[];
  approvals: ApprovalRecord[];
  toast: string | null;

  setPage: (p: PageId) => void;
  setEngineMode: (m: 'gpu' | 'cpu') => void;
  showToast: (msg: string) => void;
  hydrate: () => Promise<void>;
  saveJob: (job: Job) => Promise<void>;
  updateCurrentJob: (patch: Partial<Job> | ((j: Job) => Job)) => Promise<void>;
  deleteJob: (id: string) => Promise<void>;
  selectJob: (id: string) => Promise<void>;
  savePlate: (p: PlateMaterial) => Promise<void>;
  deletePlate: (id: string) => Promise<void>;
  saveAnilox: (a: AniloxRoller) => Promise<void>;
  deleteAnilox: (id: string) => Promise<void>;
  saveCurveSet: (set: CurveSet, curves: CompensationCurve[]) => Promise<void>;
  loadJobRelations: (jobId: string) => Promise<void>;
  saveApproval: (rec: ApprovalRecord, blob?: Blob) => Promise<void>;
  persistArtwork: (jobId: string, kind: string, blob: Blob) => Promise<void>;
}

export const useStore = create<AppState>((set, get) => ({
  page: 'jobs',
  engineMode: 'init',
  jobs: [],
  currentJobId: null,
  plates: SEED_PLATES,
  anilox: SEED_ANILOX,
  curveSets: [],
  curves: [],
  approvals: [],
  toast: null,

  setPage: (p) => set({ page: p }),
  setEngineMode: (m) => set({ engineMode: m }),
  showToast: (msg) => {
    set({ toast: msg });
    setTimeout(() => set((s) => (s.toast === msg ? { toast: null } : s)), 3200);
  },

  hydrate: async () => {
    const [jobs, plates, anilox] = await Promise.all([
      getAll('jobs'),
      getAll('plates'),
      getAll('anilox'),
    ]);
    set({
      jobs: jobs.sort((a, b) => b.updatedAt - a.updatedAt),
      plates: plates.length ? plates : SEED_PLATES,
      anilox: anilox.length ? anilox : SEED_ANILOX,
    });
  },

  saveJob: async (job) => {
    const next = { ...job, updatedAt: Date.now() };
    await putItem('jobs', next);
    set((s) => ({
      jobs: [next, ...s.jobs.filter((j) => j.id !== next.id)].sort((a, b) => b.updatedAt - a.updatedAt),
      currentJobId: s.currentJobId ?? next.id,
    }));
  },

  updateCurrentJob: async (patch) => {
    const job = get().jobs.find((j) => j.id === get().currentJobId);
    if (!job) return;
    const next = typeof patch === 'function' ? patch(job) : { ...job, ...patch };
    await get().saveJob(next);
  },

  deleteJob: async (id) => {
    await deleteItem('jobs', id);
    await deleteArtworkBlobs(id);
    set((s) => ({
      jobs: s.jobs.filter((j) => j.id !== id),
      currentJobId: s.currentJobId === id ? null : s.currentJobId,
    }));
  },

  selectJob: async (id) => {
    const job = await getItem('jobs', id);
    if (job) {
      set({ currentJobId: id });
      await get().loadJobRelations(id);
    }
  },

  savePlate: async (p) => {
    await putItem('plates', p);
    set((s) => ({ plates: [p, ...s.plates.filter((x) => x.id !== p.id)] }));
  },
  deletePlate: async (id) => {
    await deleteItem('plates', id);
    set((s) => ({ plates: s.plates.filter((x) => x.id !== id) }));
  },
  saveAnilox: async (a) => {
    await putItem('anilox', a);
    set((s) => ({ anilox: [a, ...s.anilox.filter((x) => x.id !== a.id)] }));
  },
  deleteAnilox: async (id) => {
    await deleteItem('anilox', id);
    set((s) => ({ anilox: s.anilox.filter((x) => x.id !== id) }));
  },

  saveCurveSet: async (curveSet, curves) => {
    await putItem('curveSets', curveSet);
    for (const c of curves) await putItem('curves', c);
    await get().loadJobRelations(curveSet.jobId);
    await get().updateCurrentJob({ appliedCurveSetId: curveSet.id });
  },

  loadJobRelations: async (jobId) => {
    const [sets, approvals] = await Promise.all([
      getCurveSetsByJob(jobId),
      getApprovalsByJob(jobId),
    ]);
    const sorted = sets.sort((a, b) => b.createdAt - a.createdAt);
    let curves: CompensationCurve[] = [];
    if (sorted.length) curves = await getCurvesBySet(sorted[0].id);
    set({ curveSets: sorted, curves, approvals });
  },

  saveApproval: async (rec, blob) => {
    await putItem('approvals', rec);
    if (blob) await saveArtworkBlob(rec.jobId, `approval-${rec.id}`, blob);
    set((s) => ({ approvals: [rec, ...s.approvals] }));
  },

  persistArtwork: async (jobId, kind, blob) => {
    await saveArtworkBlob(jobId, kind, blob);
  },
}));

export function useCurrentJob(): Job | undefined {
  return useStore((s) => s.jobs.find((j) => j.id === s.currentJobId));
}
