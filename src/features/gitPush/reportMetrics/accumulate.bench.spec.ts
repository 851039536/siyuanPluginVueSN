// 单遍累加耗时对比留档（非 CI 断言）：报告四聚合器由四次全量遍历改为
// accumulateReportCommits 一次遍历后，在确定性合成大数据上量一次四路 vs 单遍耗时。
// 本文件只在显式以环境变量 GP_BENCH_ACCUMULATE=1 运行时执行，避免默认测试集变慢/抖动。
import { describe, expect, it } from "vitest"
import { accumulateReportCommits } from "./accumulate"
import { aggregateAuthorStats } from "./aggregateAuthor"
import { aggregateFileStats } from "./aggregateFile"
import { aggregateDailyStats } from "./dailyStats"
import { buildRhythmStats } from "./rhythm"
import type { NumstatCommit } from "./types"

const RUN_BENCH = process.env.GP_BENCH_ACCUMULATE === "1"

describe.skipIf(!RUN_BENCH)("accumulate 耗时留档（GP_BENCH_ACCUMULATE=1 才跑）", () => {
  it("单遍不慢于四路总和（合成 20000 提交 × 4 文件）", () => {
    const commits: NumstatCommit[] = []
    const authors = ["alice", "bob", "carol", "dave", "erin", "frank"]
    for (let i = 0; i < 20000; i++) {
      const month = 1 + (i % 12)
      const day = 1 + (i % 28)
      const hour = i % 24
      commits.push({
        author: authors[i % authors.length],
        date: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:15:00+08:00`,
        files: [
          { path: `src/f${i % 211}.ts`, added: i % 13, deleted: i % 7 },
          { path: `src/g${i % 97}.tsx`, added: 2, deleted: 1 },
          { path: `src/h${i % 53}.vue`, added: 1, deleted: 0 },
          { path: `docs/d${i % 31}.md`, added: 3, deleted: 2 },
        ],
      })
    }

    const t0 = performance.now()
    aggregateAuthorStats(commits)
    aggregateFileStats(commits)
    aggregateDailyStats(commits)
    buildRhythmStats(commits)
    const fourWaysMs = performance.now() - t0

    const t1 = performance.now()
    const acc = accumulateReportCommits(commits)
    const singlePassMs = performance.now() - t1

    // 基线留档（控制台可见，不作 CI 阈值断言）
    console.info(
      `[accumulate bench] commits=20000 files/commit=4 four-ways=${fourWaysMs.toFixed(1)}ms single-pass=${singlePassMs.toFixed(1)}ms `
      + `speedup=${(fourWaysMs / singlePassMs).toFixed(2)}x authors=${acc.authors.length} files=${acc.fileMap.size}`,
    )
    expect(acc.authors.length).toBeGreaterThan(0)
    // 单遍的下界保证：不慢于四路总和的 2 倍（大量级下应明显更快，此处只防数量级回退）
    expect(singlePassMs).toBeLessThan(fourWaysMs * 2)
  }, 120_000)
})
