// 引擎单例与作业→引擎输入的编排
import { useEffect, useState } from 'react';
import { FlexoGpuEngine, type ProofInput, type ProofOutput } from './engine';
import { FlexoCpuEngine } from './cpuEngine';
import { deriveModelParams, SUBSTRATE_OPTICS, MM_PER_INCH } from './model';
import { separateArtwork, type ArtworkImage } from '../artwork/artwork';
import type { Job, ModelParams } from '../types';
import { useStore } from '../state/store';

let gpuEngine: FlexoGpuEngine | null = null;
let cpuEngine: FlexoCpuEngine | null = null;
let initPromise: Promise<{ mode: 'gpu' | 'cpu'; reason?: string }> | null = null;

export function initEngine(): Promise<{ mode: 'gpu' | 'cpu'; reason?: string }> {
  if (!initPromise) {
    initPromise = (async () => {
      try {
        gpuEngine = await FlexoGpuEngine.create();
        return { mode: 'gpu' };
      } catch (e) {
        cpuEngine = new FlexoCpuEngine();
        return { mode: 'cpu', reason: e instanceof Error ? e.message : String(e) };
      }
    })();
  }
  return initPromise;
}

export function useEngine() {
  const engineMode = useStore((s) => s.engineMode);
  const setEngineMode = useStore((s) => s.setEngineMode);
  const [reason, setReason] = useState<string>();
  useEffect(() => {
    if (engineMode !== 'init') return;
    initEngine().then((r) => {
      setEngineMode(r.mode);
      setReason(r.reason);
    });
  }, [engineMode, setEngineMode]);
  return { engineMode, fallbackReason: reason, engine: gpuEngine ?? cpuEngine };
}

export interface PreparedProof {
  input: ProofInput;
  models: Map<string, ModelParams>;
  artwork: ArtworkImage;
}

/** 由作业与稿件构建打样输入（输出分辨率按 A3<8s 预算自适应） */
export async function prepareProof(
  job: Job,
  artwork: ArtworkImage,
  luts: Map<string, number[]>,
  outputDpi: number,
): Promise<PreparedProof> {
  const plates = useStore.getState().plates;
  const aniloxList = useStore.getState().anilox;
  const plate = plates.find((p) => p.id === job.process.plateId) ?? plates[0];
  const anilox = aniloxList.find((a) => a.id === job.process.aniloxId) ?? aniloxList[0];

  const separations = job.separations.filter((s) => s.enabled);
  const activeInks = job.inks.filter((ink) => separations.some((s) => s.inkId === ink.id));
  const separated = await separateArtwork(artwork, activeInks);

  // 输出像素尺寸（以稿件物理尺寸为准，缩放到输出 dpi）
  const widthPx = Math.round((job.widthMm / MM_PER_INCH) * outputDpi);
  const heightPx = Math.round((job.heightMm / MM_PER_INCH) * outputDpi);

  const models = new Map<string, ModelParams>();
  const angles = new Map<string, number>();
  const sources: ProofInput['sources'] = [];
  const offsetsPx = new Map<string, [number, number]>();

  for (const sep of separations) {
    const mp = deriveModelParams(sep.screen, plate, anilox, job.process);
    models.set(sep.inkId, mp);
    angles.set(sep.inkId, sep.screen.angleDeg);
    const src = separated.get(sep.inkId)!;
    sources.push({ inkId: sep.inkId, source: src });
    offsetsPx.set(sep.inkId, [
      (sep.regOffsetMm[0] / MM_PER_INCH) * outputDpi,
      (sep.regOffsetMm[1] / MM_PER_INCH) * outputDpi,
    ]);
  }

  const optics = SUBSTRATE_OPTICS[job.process.substrate];
  const input: ProofInput = {
    widthPx,
    heightPx,
    dpi: outputDpi,
    sources,
    models,
    luts,
    angles,
    inks: activeInks,
    offsetsPx,
    trapPx: (job.process.trapMm / MM_PER_INCH) * outputDpi,
    substrateBase: optics.baseColor,
    metallic: optics.metallic,
  };
  return { input, models, artwork };
}

export async function runProof(
  mode: 'gpu' | 'cpu',
  input: ProofInput,
): Promise<ProofOutput> {
  const engine = mode === 'gpu' ? gpuEngine! : cpuEngine!;
  return engine.proof(input);
}

export function engineInstance(): FlexoGpuEngine | FlexoCpuEngine {
  return gpuEngine ?? cpuEngine!;
}
