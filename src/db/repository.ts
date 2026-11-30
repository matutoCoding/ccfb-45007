// IndexedDB 持久层：作业、版材、网纹辊、曲线集、签样、稿件位图
import { openDB, type IDBPDatabase } from 'idb';
import type {
  ApprovalRecord,
  CompensationCurve,
  CurveSet,
  Job,
  PlateMaterial,
  AniloxRoller,
} from '../types';

const DB_NAME = 'flexo-proof-db';
const DB_VERSION = 1;

interface FlexoDB {
  jobs: Job;
  plates: PlateMaterial;
  anilox: AniloxRoller;
  curveSets: CurveSet;
  curves: CompensationCurve;
  approvals: ApprovalRecord;
  artworkBlobs: { id: string; jobId: string; blob: Blob; kind: string };
}

let dbPromise: Promise<IDBPDatabase<any>> | null = null;

function db(): Promise<IDBPDatabase<any>> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        d.createObjectStore('jobs', { keyPath: 'id' });
        d.createObjectStore('plates', { keyPath: 'id' });
        d.createObjectStore('anilox', { keyPath: 'id' });
        const cs = d.createObjectStore('curveSets', { keyPath: 'id' });
        cs.createIndex('jobId', 'jobId');
        const cv = d.createObjectStore('curves', { keyPath: 'id' });
        cv.createIndex('curveSetId', 'curveSetId');
        const ap = d.createObjectStore('approvals', { keyPath: 'id' });
        ap.createIndex('jobId', 'jobId');
        const ab = d.createObjectStore('artworkBlobs', { keyPath: 'id' });
        ab.createIndex('jobId', 'jobId');
      },
    });
  }
  return dbPromise;
}

export async function putItem<K extends keyof FlexoDB>(store: K, value: FlexoDB[K]): Promise<void> {
  const d = await db();
  await d.put(store, value);
}

export async function getItem<K extends keyof FlexoDB>(store: K, id: string): Promise<FlexoDB[K] | undefined> {
  const d = await db();
  return d.get(store, id);
}

export async function getAll<K extends keyof FlexoDB>(store: K): Promise<FlexoDB[K][]> {
  const d = await db();
  return d.getAll(store);
}

export async function deleteItem<K extends keyof FlexoDB>(store: K, id: string): Promise<void> {
  const d = await db();
  await d.delete(store, id);
}

export async function getCurvesBySet(curveSetId: string): Promise<CompensationCurve[]> {
  const d = await db();
  return d.getAllFromIndex('curves', 'curveSetId', curveSetId);
}

export async function getCurveSetsByJob(jobId: string): Promise<CurveSet[]> {
  const d = await db();
  return d.getAllFromIndex('curveSets', 'jobId', jobId);
}

export async function getApprovalsByJob(jobId: string): Promise<ApprovalRecord[]> {
  const d = await db();
  return d.getAllFromIndex('approvals', 'jobId', jobId);
}

export async function saveArtworkBlob(jobId: string, kind: string, blob: Blob): Promise<string> {
  const d = await db();
  const id = `${jobId}-${kind}-${blob.size}`;
  await d.put('artworkBlobs', { id, jobId, blob, kind });
  return id;
}

export async function loadArtworkBlobs(jobId: string): Promise<{ kind: string; blob: Blob }[]> {
  const d = await db();
  const rows = await d.getAllFromIndex('artworkBlobs', 'jobId', jobId);
  return rows.map((r: any) => ({ kind: r.kind, blob: r.blob as Blob }));
}

export async function deleteArtworkBlobs(jobId: string): Promise<void> {
  const d = await db();
  const rows = await d.getAllFromIndex('artworkBlobs', 'jobId', jobId);
  const tx = d.transaction('artworkBlobs', 'readwrite');
  await Promise.all(rows.map((r: any) => tx.store.delete(r.id)));
  await tx.done;
}
