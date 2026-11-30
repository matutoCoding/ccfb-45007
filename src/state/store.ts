/**
 * 应用状态 — 轻量自研 store（无外部依赖）
 *
 * 数据流：用户操作 → 更新 current Job → 立即持久化（IndexedDB）
 *        → 订阅者重渲染 / 触发重打样。
 */
import { useSyncExternalStore } from 'react';
import type { ChannelConfig, Job, SignoffRecord } from '../model/types';
import * as store from '../db/store';
import { makeSampleJob, makeMetallizedJob } from '../model/presets';

export type PageKey = 'jobs' | 'plate' | 'screen' | 'proof' | 'curve' | 'signoff';

export interface ProofSettings {
  /** 放大倍率：1 = 1mm 对应多少屏幕 mm */
  zoom: number;
  /** 视口中心（版面归一化 0..1） */
  cx: number;
  cy: number;
  /** 图层模式 */
  mode: 'composite' | 'single' | 'ink' | 'plate';
  /** 单版查看时高亮的色版 id */
  focusChannel: string | null;
  /** 显示网点网格参考线 */
  showGrid: boolean;
  /** 显示套准标记 */
  showReg: boolean;
  /** 背光强度（透明膜） */
  backlight: number;
  /** 变更加载状态 */
  busy: boolean;
  busyLabel: string;
}

export interface AppState {
  ready: boolean;
  page: PageKey;
  jobs: Job[];
  current: Job | null;
  signoffs: SignoffRecord[];
  proof: ProofSettings;
  gpu: { available: boolean; info: string; error: string | null };
  /** 最近一次打样统计 */
  sim: { ms: number; px: number; maxDev: number; at: number | null };
  toast: { id: string; kind: 'ok' | 'warn' | 'err' | 'info'; text: string } | null;
  /** 打样/补偿过程中的实时指标 */
  metrics: { maxResidual: number; at: number } | null;
}

const DEFAULT_PROOF: ProofSettings = {
  zoom: 8,
  cx: 0.5,
  cy: 0.5,
  mode: 'composite',
  focusChannel: null,
  showGrid: false,
  showReg: true,
  backlight: 0.92,
  busy: false,
  busyLabel: '',
};

const initial: AppState = {
  ready: false,
  page: 'jobs',
  jobs: [],
  current: null,
  signoffs: [],
  proof: { ...DEFAULT_PROOF },
  gpu: { available: false, info: '', error: null },
  sim: { ms: 0, px: 0, maxDev: 0, at: null },
  toast: null,
  metrics: null,
};

let state: AppState = initial;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  emit();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState(): AppState {
  return state;
}

export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(getState()), () => sel(getState()));
}

/* ------------------------------------------------------------------ */
/* 初始化                                                              */
/* ------------------------------------------------------------------ */

type ToastFn = (kind: 'ok' | 'warn' | 'err' | 'info', text: string) => void;
let toastFn: ToastFn = () => {};
export function bindToast(fn: ToastFn): void {
  toastFn = fn;
}

export function toast(kind: 'ok' | 'warn' | 'err' | 'info', text: string): void {
  const id = Math.random().toString(36).slice(2);
  set({ toast: { id, kind, text } });
  toastFn(kind, text);
  window.setTimeout(() => {
    if (getState().toast?.id === id) set({ toast: null });
  }, 3200);
}

export async function bootstrap(): Promise<void> {
  let jobs = await store.listJobs();
  if (jobs.length === 0) {
    const a = makeSampleJob();
    const b = makeMetallizedJob();
    await store.saveJob(a);
    await store.saveJob(b);
    jobs = [a, b];
  }
  const signoffs = await store.listSignoffs();
  const lastId = await store.getSetting<string>('lastJob', jobs[0]?.id ?? '');
  const current = jobs.find((j) => j.id === lastId) ?? jobs[0] ?? null;
  set({
    ready: true,
    jobs,
    signoffs,
    current,
    page: current?.artwork ? 'proof' : 'jobs',
  });
  if (current) await store.setSetting('lastJob', current.id);
}

export function setPage(page: PageKey): void {
  set({ page });
}

export function setGpu(gpu: AppState['gpu']): void {
  set({ gpu });
}

export function setProof(patch: Partial<ProofSettings>): void {
  set({ proof: { ...state.proof, ...patch } });
}

export function setSim(sim: AppState['sim']): void {
  set({ sim });
}

export function setMetrics(metrics: AppState['metrics']): void {
  set({ metrics });
}

/* ------------------------------------------------------------------ */
/* 作业操作                                                            */
/* ------------------------------------------------------------------ */

export async function selectJob(id: string): Promise<void> {
  const job = await store.getJob(id);
  if (!job) return;
  await store.setSetting('lastJob', id);
  set({ current: job, page: job.artwork ? 'proof' : 'jobs' });
}

/** 修改当前作业（草稿态），可选是否立即落库 */
export async function updateJob(mut: (job: Job) => Job | void, persist = true): Promise<Job | null> {
  if (!state.current) return null;
  const next = structuredClone(state.current);
  const ret = mut(next);
  const job = (ret ?? next) as Job;
  job.updatedAt = Date.now();
  set({
    current: job,
    jobs: state.jobs.map((j) => (j.id === job.id ? job : j)),
  });
  if (persist) await store.saveJob(job);
  return job;
}

export async function createJob(name: string, customer: string): Promise<Job> {
  const job = makeSampleJob();
  job.id = `job_${Math.random().toString(36).slice(2, 10)}`;
  job.name = name || job.name;
  job.customer = customer || job.customer;
  job.artwork = null;
  job.status = 'draft';
  await store.saveJob(job);
  const jobs = await store.listJobs();
  set({ jobs, current: job, page: 'jobs' });
  await store.setSetting('lastJob', job.id);
  return job;
}

export async function removeJob(id: string): Promise<void> {
  await store.deleteJob(id);
  const jobs = await store.listJobs();
  const current = state.current?.id === id ? (jobs[0] ?? null) : state.current;
  set({ jobs, current, page: current ? state.page : 'jobs' });
  if (current) await store.setSetting('lastJob', current.id);
}

export async function duplicateJob(id: string): Promise<void> {
  const src = await store.getJob(id);
  if (!src) return;
  const copy: Job = structuredClone(src);
  copy.id = `job_${Math.random().toString(36).slice(2, 10)}`;
  copy.name = `${src.name}（副本）`;
  copy.status = 'draft';
  copy.createdAt = Date.now();
  await store.saveJob(copy);
  const jobs = await store.listJobs();
  set({ jobs, current: copy, page: 'jobs' });
}

export async function refreshJobs(): Promise<void> {
  const jobs = await store.listJobs();
  set({ jobs, current: jobs.find((j) => j.id === state.current?.id) ?? state.current });
}

export async function refreshSignoffs(): Promise<void> {
  set({ signoffs: await store.listSignoffs() });
}

/* ------------------------------------------------------------------ */
/* 色版操作                                                            */
/* ------------------------------------------------------------------ */

export function patchChannel(id: string, mut: (ch: ChannelConfig) => void): Promise<Job | null> {
  return updateJob((job) => {
    const ch = job.channels.find((c) => c.id === id);
    if (ch) mut(ch);
  });
}

export function addChannel(ch: ChannelConfig): Promise<Job | null> {
  return updateJob((job) => {
    if (job.channels.length >= 8) return job;
    job.channels.push(ch);
  });
}

export function removeChannel(id: string): Promise<Job | null> {
  return updateJob((job) => {
    job.channels = job.channels.filter((c) => c.id !== id);
  });
}

export function resolvedChannel(id: string | null): ChannelConfig | null {
  if (!state.current) return null;
  return state.current.channels.find((c) => c.id === id) ?? state.current.channels[0] ?? null;
}
