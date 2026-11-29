/**
 * 골든 대상지 점검: 원문으로 확정한 값이 운영 사이트에서 그대로 나오는지 확인한다.
 * 법령·조례·고시·LH 공고가 바뀌거나 외부 API가 깨지면 여기서 실패한다 (주간 자동 실행).
 * 실행: GOLDEN=1 npx vitest run --config regression/vitest.config.ts regression/golden.test.ts
 */
import { describe, it, expect } from "vitest";
import { newProject, applyReview } from "../lib/project/store";
import { resolveParams } from "../lib/review/params";
import type { SiteReviewResult } from "../lib/types";
import type { ReviewRow } from "../lib/review/types";

const BASE = process.env.REGRESSION_BASE ?? "https://lh-plan-lab.vercel.app";
const RUN = process.env.GOLDEN === "1";

interface Golden {
  name: string;
  address: string;
  extra?: string[];
  expect: (ctx: { data: SiteReviewResult; rows: ReviewRow[]; params: ReturnType<typeof resolveParams> }) => void;
}

const row = (rows: ReviewRow[], id: string) => { const r = rows.find((x) => x.id === id); expect(r, `행 ${id}`).toBeTruthy(); return r!; };

const GOLDEN: Golden[] = [
  {
    name: "천호동 416-3 — 천호·성내 재정비촉진지구 존치관리구역 (서울시고시 2026-393·2025-552)",
    address: "서울특별시 강동구 천호동 416-3",
    expect: ({ data, rows, params }) => {
      expect(data.parcel?.area, "토지대장 면적").toBe(913);
      expect(params.far?.value).toBe(800);
      expect(params.bcr?.value).toBe(60);
      expect(params.maxHeight?.value).toBe(120);
      expect(params.residentialFarCap?.value).toBe(400);
      expect(row(rows, "zone.renewal-promotion").content).toContain("존치관리구역");
      expect(row(rows, "plan.override").content).not.toContain("미반영");
      // 토지이음은 클라우드 IP를 간헐적으로 막음(앱에서는 브라우저가 대신 읽음) — 원문을 받았을 때만 환산값 확인
      if (data.eumDesignationText) expect(row(rows, "plan.height").content).toMatch(/대공방어협조구역: 지상 1\d\d(\.\d)?m/);
      expect(row(rows, "park.nonres").params?.parkingNonResSqm).toBe(134);
    },
  },
  {
    name: "천호동 416-2 — 라이브러리 미등록 필지: 서울도시공간포털 획지 결정내용으로 자동 확정",
    address: "서울특별시 강동구 천호동 416-2",
    expect: ({ data, rows, params }) => {
      expect(data.seoulDistrictPlan?.zoneName).toContain("천호·성내");
      expect(params.far?.value).toBe(800);
      expect(params.bcr?.value).toBe(60);
      expect(params.maxHeight?.value).toBe(120);
      expect(params.useApartment?.value).toBe("conditional");
      expect(row(rows, "plan.override").content).not.toContain("미반영");
    },
  },
  {
    name: "청주 오송읍 만수리 866·867·869·870 합필 — 오송생명과학단지 상업4-5 (국토부고시 2018-698)",
    address: "충청북도 청주시 흥덕구 오송읍 만수리 866",
    extra: ["867", "869", "870"].map((n) => `충청북도 청주시 흥덕구 오송읍 만수리 ${n}`),
    expect: ({ data, rows, params }) => {
      expect(data.parcel?.area, "합필 토지대장 면적").toBeCloseTo(1948.8, 1);
      expect(row(rows, "plan.district").content).toContain("상업4");
      expect(params.far?.value).toBe(1000);
      expect(params.bcr?.value).toBe(80);
      expect(params.useApartment?.value).toBe("prohibited");
      expect(params.useOfficetel?.value).toBe("allowed");
    },
  },
];

describe.skipIf(!RUN)("골든 대상지", () => {
  for (const g of GOLDEN) {
    it(g.name, async () => {
      const res = await fetch(`${BASE}/api/site-review`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: g.address, parcelAddresses: g.extra ?? [], businessMode: "purchase", lhSupplyType: "youth", skipWebSearch: true }),
        signal: AbortSignal.timeout(120_000),
      });
      expect(res.ok, `HTTP ${res.status}`).toBe(true);
      const data = await res.json() as SiteReviewResult;
      let p = newProject({ address: g.address, extraParcels: g.extra ?? [], business: "lh-purchase", uses: ["apartment", "urban", "officetel"], supplies: ["youth"] });
      p = applyReview(p, data);
      g.expect({ data, rows: p.rows, params: resolveParams(p.rows) });
    }, 140_000);
  }
});
