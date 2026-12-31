/** 2026 全年示例数据包：能被本版导入逻辑解析、落库、再导出往返不丢。 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSqlJsDriver } from '../src/data/driver';
import { Repo, validateExportData } from '../src/data/repo';
import type { ExportData } from '../src/data/types';

const wasmBinary = readFileSync(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);
const raw = readFileSync(new URL('../riji-sample-2026.json', import.meta.url), 'utf8');
const sample = JSON.parse(raw) as ExportData & { _sample?: { label: string } };

describe('示例数据包 riji-sample-2026.json', () => {
  it('明确标注示例，覆盖 2026 全年且含断记日', () => {
    expect(sample._sample?.label).toContain('示例');
    expect(sample.schemaVersion).toBe(5);
    const t = sample.tables;
    const dates = new Set(t.mealEntries.map((e) => e.date));
    expect(Math.min(...[...dates].map((d) => +d.slice(5, 7)))).toBe(1);
    expect([...dates].some((d) => d.startsWith('2026-12'))).toBe(true);
    expect(dates.size).toBeLessThan(365); // 有断记日，不是天天满格
    expect(dates.size).toBeGreaterThan(280);
    expect(t.healthDays.length).toBeGreaterThan(300);
    expect(t.screenDays.length).toBeGreaterThan(300);
    expect(t.reflections.some((r) => r.feeling && !r.q1)).toBe(true); // 只点体感
    expect(t.healthDays.some((d) => d.stepsOrigin === 'com.huawei.health')).toBe(true);
  });

  it('validateExportData 通过，导入落库后导出往返条数一致', async () => {
    const { tables, sourceVersion } = validateExportData(sample);
    expect(sourceVersion).toBe(5);
    const repo = new Repo(await createSqlJsDriver({ wasmBinary, persist: false } as never));
    await repo.init();
    await repo.importAll(sample);
    const out = await repo.exportAll();
    for (const k of ['mealEntries', 'weights', 'events', 'reflections', 'strength', 'cardio', 'healthDays', 'screenDays'] as const) {
      expect(out.tables[k].length, k).toBe(tables[k].length);
    }
    expect(await repo.recordedDayCount()).toBeGreaterThan(280);
  });
});
