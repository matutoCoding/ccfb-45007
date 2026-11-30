/**
 * IndexedDB 存储层
 *
 * 库：flexo-proof-lab
 *  · jobs         作业（含工艺参数与版位引用）
 *  · assets       稿件位图（PNG blob）与签样图
 *  · signoffs     签样记录
 *  · settings     应用设置（当前作业、界面偏好）
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Job, SignoffRecord } from '../model/types';

interface StoredAsset {
  id: string;
  blob: Blob;
  w: number;
  h: number;
  kind: 'plate' | 'preview' | 'proof' | 'thumb';
  createdAt: number;
}

interface AppSettings {
  key: string;
  value: unknown;
}

interface FlexoDB extends DBSchema {
  jobs: { key: string; value: Job; indexes: { 'by-updated': number } };
  assets: { key: string; value: StoredAsset };
  signoffs: { key: string; value: SignoffRecord; indexes: { 'by-created': number } };
  settings: { key: string; value: AppSettings };
}

let dbPromise: Promise<IDBPDatabase<FlexoDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<FlexoDB>> {
  if (!dbPromise) {
    dbPromise = openDB<FlexoDB>('flexo-proof-lab', 1, {
      upgrade(db) {
        const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
        jobs.createIndex('by-updated', 'updatedAt');
        db.createObjectStore('assets', { keyPath: 'id' });
        const so = db.createObjectStore('signoffs', { keyPath: 'id' });
        so.createIndex('by-created', 'createdAt');
        db.createObjectStore('settings', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

/* ---------------- 作业 ---------------- */

export async function listJobs(): Promise<Job[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex('jobs', 'by-updated');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getJob(id: string): Promise<Job | undefined> {
  return (await getDB()).get('jobs', id);
}

export async function saveJob(job: Job): Promise<void> {
  const db = await getDB();
  await db.put('jobs', { ...job, updatedAt: Date.now() });
}

export async function deleteJob(id: string): Promise<void> {
  const db = await getDB();
  const job = await db.get('jobs', id);
  await db.delete('jobs', id);
  if (job?.artwork) {
    for (const assetId of Object.values(job.artwork.plates)) await deleteAsset(assetId);
    if (job.artwork.preview) await deleteAsset(job.artwork.preview);
  }
}

/* ---------------- 资产 ---------------- */

export async function putAsset(a: Omit<StoredAsset, 'createdAt'>): Promise<void> {
  const db = await getDB();
  await db.put('assets', { ...a, createdAt: Date.now() });
}

export async function getAsset(id: string): Promise<StoredAsset | undefined> {
  return (await getDB()).get('assets', id);
}

export async function getAssetBlob(id: string): Promise<Blob | undefined> {
  return (await getAsset(id))?.blob;
}

export async function deleteAsset(id: string): Promise<void> {
  await (await getDB()).delete('assets', id);
}

/** Blob → object URL（调用方负责 revoke） */
export async function assetURL(id: string): Promise<string | null> {
  const a = await getAsset(id);
  return a ? URL.createObjectURL(a.blob) : null;
}

/* ---------------- 签样 ---------------- */

export async function listSignoffs(): Promise<SignoffRecord[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex('signoffs', 'by-created');
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveSignoff(rec: SignoffRecord): Promise<void> {
  await (await getDB()).put('signoffs', rec);
}

export async function deleteSignoff(id: string): Promise<void> {
  const db = await getDB();
  const rec = await db.get('signoffs', id);
  if (rec?.proofAssetId) await deleteAsset(rec.proofAssetId);
  await db.delete('signoffs', id);
}

/* ---------------- 设置 ---------------- */

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await (await getDB()).get('settings', key);
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await getDB()).put('settings', { key, value });
}

/* ---------------- 统计 ---------------- */

export async function storeUsage(): Promise<{ jobs: number; signoffs: number; assets: number }> {
  const db = await getDB();
  const [jobs, signoffs, assets] = await Promise.all([
    db.count('jobs'),
    db.count('signoffs'),
    db.count('assets'),
  ]);
  return { jobs, signoffs, assets };
}
