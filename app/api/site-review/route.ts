import { NextRequest, NextResponse } from "next/server";
import { findZoningStandard } from "../../../lib/zoning-standards";
import { searchOfficialSources } from "../../../lib/server/official-search";
import { collectOfficialDocuments } from "../../../lib/server/official-document-ingest";
import { collectEumPlanDocuments } from "../../../lib/server/eum-gosi";
import { checkNearbyFacilities, checkPlannedStations, checkTransit } from "../../../lib/server/transit";
import { fetchEumDesignationText } from "../../../lib/review/eum-shared";
import { querySeoulDistrictPlan, querySeoulLotLines, queryRecentSeoulBulkGosi, querySeoulPlanTextRules } from "../../../lib/server/seoul-upis";
import { KNOWN_BULK_NOS } from "../../../lib/review/seoul-bulk-gosi";
import { NEW_TOWN_HINT } from "../../../lib/review/special-zones";
import { findLatestLhPurchaseNotice } from "../../../lib/server/lh-notice";
import { normalizeAssemblyAddresses, MAX_EXTRA_PARCELS } from "../../../lib/parcel-assembly";
import type { OrdinanceArticleCandidate } from "../../../lib/server/ordinance-articles";
import { searchOrdinanceElis, fetchOrdinanceElis } from "../../../lib/server/elis";
import { fetchJson, fetchLawPayload, searchLaw, searchOrdinance, lawGovernmentFromAddress, localGovernmentFromAddress, type LawRecord, type OrdinanceRecord } from "../../../lib/server/law-api";
import { extractOrdinanceArticles, findArticleByNumber, findArticlesByKeyword } from "../../../lib/server/ordinance-articles";
import { collectSiteFacts, landCharacteristics } from "../../../lib/server/site-facts";
import { classifyDesignations } from "../../../lib/review/special-zones";
import { NATIONAL_ARTICLES, NATIONAL_LAWS, ORDINANCE_TOPICS, type CollectedArticle } from "../../../lib/review/collect-topics";
import { findLhPurchaseNotice, noticeIsOpen, koreaLocalDay } from "../../../lib/metro-annex-lh-catalog";

type ParcelReview = {
  inputAddress: string;
  location: Awaited<ReturnType<typeof geocode>> | null;
  parcel: Awaited<ReturnType<typeof getParcelInfo>>;
  landUse: Array<{ category: string; name: string; code: string; source: string; status: "verified" }>;
  errors: string[];
};

const LAW_QUERIES = [
  "건축법",
  "국토의 계획 및 이용에 관한 법률",
  "주택법",
  "주택법 시행령",
  "공공주택 특별법",
  "공공주택 특별법 시행령",
  "주차장법",
  "주차장법 시행령",
  "주차장법 시행규칙",
  "건축법 시행령",
  "국토의 계획 및 이용에 관한 법률 시행령",
  "주택건설기준 등에 관한 규정",
  "소방시설 설치 및 관리에 관한 법률",
  "건축물의 피난ㆍ방화구조 등의 기준에 관한 규칙",
  "장애인ㆍ노인ㆍ임산부 등의 편의증진 보장에 관한 법률",
  "녹색건축물 조성 지원법 시행령",
];

const LAND_USE_LAYERS = [
  { code: "LT_C_UQ111", category: "용도지역", label: "도시지역" },
  { code: "LT_C_UQ112", category: "용도지역", label: "관리지역" },
  { code: "LT_C_UQ113", category: "용도지역", label: "농림지역" },
  { code: "LT_C_UQ114", category: "용도지역", label: "자연환경보전지역" },
  { code: "LT_C_UQ121", category: "용도지구", label: "경관지구" },
  { code: "LT_C_UQ123", category: "용도지구", label: "고도지구" },
  { code: "LT_C_UQ124", category: "용도지구", label: "방화지구" },
  { code: "LT_C_UQ126", category: "용도지구", label: "보호지구" },
  { code: "LT_C_UD801", category: "용도구역", label: "개발제한구역" },
  { code: "LT_C_UQ162", category: "용도구역", label: "도시자연공원구역" },
  { code: "LT_C_UPISUQ161", category: "도시계획", label: "지구단위계획구역" },
  { code: "LT_C_UPISUQ171", category: "도시계획", label: "개발행위허가제한지역" },
];

function getHeaderOrEnv(request: NextRequest, header: string, envName: string) {
  return request.headers.get(header)?.trim() || process.env[envName]?.trim() || "";
}

function assertVWorldResponse(data: Record<string, unknown>) {
  const response = data?.response as { status?: string; error?: { code?: string; text?: string } } | undefined;
  if (response?.status !== "ERROR") return;
  const code = response.error?.code ? `${response.error.code} · ` : "";
  throw new Error(`${code}${response.error?.text || "VWorld 요청이 거부되었습니다."}`);
}

function propertyText(properties: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = properties[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return null;
}

function geometryArea(geometry: { type?: string; coordinates?: unknown } | undefined) {
  if (!geometry?.coordinates) return null;
  const ringArea = (ring: number[][]) => {
    if (ring.length < 3) return 0;
    const meanLat = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
    const xScale = 111_320 * Math.cos(meanLat * Math.PI / 180);
    const yScale = 110_540;
    let sum = 0;
    for (let index = 0; index < ring.length; index += 1) {
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      sum += current[0] * xScale * next[1] * yScale - next[0] * xScale * current[1] * yScale;
    }
    return Math.abs(sum) / 2;
  };
  const polygonArea = (rings: number[][][]) => rings.reduce((sum, ring, index) => sum + ringArea(ring) * (index === 0 ? 1 : -1), 0);
  if (geometry.type === "Polygon") return polygonArea(geometry.coordinates as number[][][]);
  if (geometry.type === "MultiPolygon") return (geometry.coordinates as number[][][][]).reduce((sum, polygon) => sum + polygonArea(polygon), 0);
  return null;
}

async function geocode(address: string, key: string, domain: string) {
  let lastError: Error | null = null;
  for (const category of ["parcel", "road"] as const) {
    const params = new URLSearchParams({
      service: "search",
      request: "search",
      version: "2.0",
      size: "5",
      page: "1",
      query: address,
      type: "address",
      category,
      format: "json",
      errorformat: "json",
      key,
      domain,
    });
    try {
      const data = await fetchJson(`https://api.vworld.kr/req/search?${params.toString()}`);
      assertVWorldResponse(data);
      const items = (data?.response?.result?.items ?? []) as Array<{point?:{x?:number|string;y?:number|string};address?:{road?:string;parcel?:string};title?:string}>;
      // A postcode/parcel query can return a nearby address as its first VWorld hit.
      // Never infer geometry and FAR for a *different cadastral lot*.
      const parseLot = (raw: string) => {
        const m = raw.trim().match(/([가-힣0-9]+?(?:동\d*가|동|읍|면|리|가))\s*(산\s*)?(\d+(?:-\d+)?)(?:\s*번지)?$/);
        return m ? {dong:m[1],mountain:Boolean(m[2]),lot:m[3]} : null;
      };
      const expectedLot=parseLot(address);
      // Require district + cadastral-dong + 산번지 flag + main/sub lot number.
      // Same number in 공덕동 and 아현동, or 산 1-1 vs 1-1, is a different parcel.
      // 입력한 시·도/시·군·구 (예: "서울 동대문구", "동대문구") — 약칭도 허용
      const SIDO: Record<string,string>={서울:"서울특별시",부산:"부산광역시",대구:"대구광역시",인천:"인천광역시",광주:"광주광역시",대전:"대전광역시",울산:"울산광역시",세종:"세종특별자치시",경기:"경기도",강원:"강원",충북:"충청북도",충남:"충청남도",전북:"전북",전남:"전라남도",경북:"경상북도",경남:"경상남도",제주:"제주특별자치도"};
      const districtTokens=(expectedLot ? address.slice(0, address.lastIndexOf(expectedLot.dong)) : "").split(/\s+/).filter(Boolean)
        .map((t)=>SIDO[t] ?? t).map((t)=>t.replace(/(특별시|광역시|특별자치시|특별자치도)$/,""));
      const candidateMatches=(candidate: typeof items[number])=>{
        if(!candidate.point?.x || !candidate.point?.y)return false;
        if(!expectedLot)return true; // road address fallback
        const returned=candidate.address?.parcel||"";
        const actual=parseLot(returned);
        if(!actual || actual.dong!==expectedLot.dong || actual.lot!==expectedLot.lot ||
          actual.mountain!==expectedLot.mountain)return false;
        const compact=returned.replace(/\s+/g,"");
        // Short VWorld cadastral labels do not include parent district; otherwise
        // don't allow a same-named dong from a different 시군구.
        // 같은 이름의 동이 다른 시·군·구에 있을 수 있음 → 입력한 시·도/시·군·구가 모두 들어 있어야 함
        if(returned.includes(" ") && districtTokens.some((t)=>!compact.includes(t)))return false;
        return true;
      };
      const matched=items.filter(candidateMatches);
      // 시·군·구 없이 "장안동 432-1"처럼 넣었는데 여러 지역에 같은 지번이 있으면 임의로 고르지 않는다
      const regionOf=(c: typeof items[number])=>(c.address?.parcel||"").split(/\s+/).slice(0,2).join(" ");
      const regions=[...new Set(matched.map(regionOf))];
      if(expectedLot && !districtTokens.length && regions.length>1)
        throw new Error(`같은 지번이 여러 지역에 있습니다: ${matched.map((c)=>c.address?.parcel).filter(Boolean).join(" / ")} — 시·군·구까지 입력하세요.`);
      const item=matched[0];
      if (!item?.point?.x || !item?.point?.y) {
        if (expectedLot && items.length) lastError = new Error(`VWorld의 조회 결과가 입력한 ${expectedLot.dong} ${expectedLot.mountain?"산 ":""}${expectedLot.lot}과 다릅니다. 다른 법정동 또는 산번지의 면적·법규를 합산하지 않았습니다.`);
        continue;
      }
      return {
        address: item.address?.road || item.address?.parcel || item.title,
        parcelAddress: item.address?.parcel || null,
        x: String(item.point.x),
        y: String(item.point.y),
      };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("같은 지번이")) throw error;
      lastError = error instanceof Error ? error : new Error("알 수 없는 오류");
    }
  }
  throw lastError ?? new Error("주소에 해당하는 좌표를 찾지 못했습니다.");
}

async function getLandUse(x: string, y: string, key: string, domain: string) {
  const results = await Promise.allSettled(LAND_USE_LAYERS.map(async (layer) => {
    const params = new URLSearchParams({
      service: "data",
      request: "GetFeature",
      data: layer.code,
      key,
      domain,
      format: "json",
      geometry: "false",
      attribute: "true",
      size: "20",
      crs: "EPSG:4326",
      geomFilter: `POINT(${x} ${y})`,
    });
    const data = await fetchJson(`https://api.vworld.kr/req/data?${params.toString()}`);
    assertVWorldResponse(data);
    const features = data?.response?.result?.featureCollection?.features ?? [];
    return features.map((feature: { properties?: Record<string, unknown> }) => {
      const properties = feature.properties ?? {};
      const name = propertyText(properties, ["dgm_nm", "DGM_NM", "uname", "UNAME", "name", "NAME", "label", "LABEL"]) || layer.label;
      return {
        category: layer.category,
        name,
        code: layer.code,
        source: "국가공간정보포털 VWorld",
        status: "verified" as const,
      };
    });
  }));
  const values = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  // VWorld LT_C_UQ111 returns both a broad '도시지역' and a detailed
  // 용도지역 at the same point. These are hierarchy, not mixed zoning.
  const detailedZone=values.some(v=>v.category==="용도지역" && !["도시지역","관리지역","농림지역","자연환경보전지역"].includes(v.name));
  const specificValues=detailedZone ? values.filter(v=>v.category!=="용도지역" ||
    !["도시지역","관리지역","농림지역","자연환경보전지역"].includes(v.name)) : values;
  const errors = results.flatMap((result) => result.status === "rejected"
    ? [result.reason instanceof Error ? result.reason.message : "알 수 없는 오류"]
    : []);
  return {
    items: specificValues.filter((item, index) => specificValues.findIndex((candidate) => `${candidate.code}-${candidate.name}` === `${item.code}-${item.name}`) === index),
    errors: [...new Set(errors)],
  };
}

function geometryBox(geometry: { coordinates?: unknown } | undefined): [number, number, number, number] | undefined {
  const points: number[][] = [];
  const walk = (v: unknown) => { if (Array.isArray(v) && typeof v[0] === "number") points.push(v as number[]); else if (Array.isArray(v)) v.forEach(walk); };
  walk(geometry?.coordinates);
  if (!points.length) return undefined;
  return [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
}

async function getParcelInfo(x: string, y: string, key: string, domain: string) {
  for (const dataCode of ["LP_PA_CBND_BUBUN", "LP_PA_CBND_BONBUN"]) {
    const params = new URLSearchParams({
      service: "data",
      request: "GetFeature",
      data: dataCode,
      key,
      domain,
      format: "json",
      geometry: "true",
      attribute: "true",
      size: "1",
      crs: "EPSG:4326",
      geomFilter: `POINT(${x} ${y})`,
    });
    try {
      const data = await fetchJson(`https://api.vworld.kr/req/data?${params.toString()}`);
      assertVWorldResponse(data);
      const feature = data?.response?.result?.featureCollection?.features?.[0] as {
        properties?: Record<string, unknown>;
        geometry?: { type?: string; coordinates?: unknown };
      } | undefined;
      if (!feature) continue;
      const properties = feature.properties ?? {};
      const rawArea = propertyText(properties, ["p_area", "P_AREA", "parcel_area", "PARCEL_AREA", "area", "AREA", "지적면적"]);
      const exactArea = rawArea ? Number(String(rawArea).replaceAll(",", "")) : NaN;
      const calculatedArea = geometryArea(feature.geometry);
      return {
        area: Number.isFinite(exactArea) && exactArea > 0 ? exactArea : calculatedArea ? Math.round(calculatedArea * 10) / 10 : null,
        landCategory: propertyText(properties, ["jimok_nm", "JIMOK_NM", "jimok", "JIMOK", "land_category", "LAND_CATEGORY", "지목"]),
        pnu: propertyText(properties, ["pnu", "PNU"]),
        source: Number.isFinite(exactArea) && exactArea > 0 ? "국가공간정보포털 VWorld 지적속성" : "국가공간정보포털 VWorld 지적도형",
        approximate: !(Number.isFinite(exactArea) && exactArea > 0),
        bbox: geometryBox(feature.geometry),
      };
    } catch {
      // Some VWorld keys do not include cadastral data access; continue with land-use review.
    }
  }
  return null;
}

export const runtime = "nodejs";
// 국내 공공 시스템(법령·ELIS·VWorld) 접근 안정성: 서울 리전 우선
export const preferredRegion = "icn1";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { address?: string; parcelAddresses?: string[]; businessMode?: string; regionalOffice?: string; lhSupplyType?: string; skipWebSearch?: boolean } | null;
  const address = body?.address?.trim();
  if (!address) return NextResponse.json({ error: "검토할 주소가 필요합니다." }, { status: 400 });

  const vworldKey = getHeaderOrEnv(request, "x-vworld-api-key", "VWORLD_API_KEY");
  const lawOc = getHeaderOrEnv(request, "x-law-api-oc", "LAW_OPEN_API_OC");
  const missing: string[] = [];
  const errors: string[] = [];
  if (!vworldKey) missing.push("VWORLD_API_KEY");
  if (!lawOc) missing.push("LAW_OPEN_API_OC");

  let location: Awaited<ReturnType<typeof geocode>> | null = null;
  let parcel: Awaited<ReturnType<typeof getParcelInfo>> = null;
  let landUse: ParcelReview["landUse"] = [];
  if (vworldKey) {
    try {
      location = await geocode(address, vworldKey, request.nextUrl.origin);
      const [vworldLandUse, vworldParcel] = await Promise.all([
        getLandUse(location.x, location.y, vworldKey, request.nextUrl.origin),
        getParcelInfo(location.x, location.y, vworldKey, request.nextUrl.origin),
      ]);
      parcel = vworldParcel;
      // The live zoning layer takes precedence over a cached preset; never mix historically conflicting zone names.
      landUse = vworldLandUse.items;
      if (vworldLandUse.errors.length) errors.push(`VWorld 용도지역 일부 조회 실패: ${vworldLandUse.errors.join(" / ")}`);
      if (vworldLandUse.items.length === 0) errors.push("VWorld 좌표는 확인했지만 해당 위치의 용도지역 응답이 없습니다.");
    } catch (error) {
      errors.push(`VWorld 조회 실패: ${error instanceof Error ? error.message : "알 수 없는 오류"}`);
    }
  }

  // 대지 현황 자동 수집: 토지특성(공부 면적·도로접면), 인접 도로, 건축물대장·인허가
  const dataKey = process.env.DATA_GO_KR_API_KEY?.trim() ?? "";
  const siteFactsPromise = collectSiteFacts({ pnu: parcel?.pnu ?? null, bbox: parcel?.bbox ?? null, vworldKey, domain: request.nextUrl.origin, dataKey });
  // LH 0.3대 특례 입지: 도시철도역 출구·대학교까지 직선거리
  const transitPromise = vworldKey && location?.x && location?.y
    ? Promise.all([
        checkTransit(Number(location.x), Number(location.y), vworldKey, request.nextUrl.origin).catch(() => null),
        checkPlannedStations(Number(location.x), Number(location.y), async (a) => {
          const g = await geocode(a, vworldKey, request.nextUrl.origin);
          return g ? { x: Number(g.x), y: Number(g.y) } : null;
        }).catch(() => [] as Awaited<ReturnType<typeof checkPlannedStations>>),
      ]).then(([t, planned]) => t ? { ...t, planned } : null)
    : Promise.resolve(null);
  // 지반고 (대공방어협조구역 위탁고도·비행안전구역 표면높이를 지상 높이로 환산)
  const groundPromise = location?.x && location?.y
    ? fetch(`https://api.open-meteo.com/v1/elevation?latitude=${location.y}&longitude=${location.x}`, { signal: AbortSignal.timeout(6000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { elevation?: number[] } | null) => typeof j?.elevation?.[0] === "number"
          ? { elevation: j.elevation[0], source: "Copernicus DEM GLO-90 (Open-Meteo Elevation API) — 추정 지반고 ±수 m", url: "https://open-meteo.com/en/docs/elevation-api" }
          : null)
        .catch(() => null)
    : Promise.resolve(null);
  // 서울 지구단위계획: 서울도시공간포털 획지 결정내용(용도·밀도·높이) — 서울 대상지는 항상 조회(구역 밖이면 null)
  const seoulPlanPromise = location?.x && location?.y && /^서울/.test((location.parcelAddress ?? address).trim())
    ? querySeoulDistrictPlan(Number(location.x), Number(location.y))
      .then(async (lot) => {
        if (!lot) return lot;
        const [lines, recentBulkGosi, planRules] = await Promise.all([
          parcel?.pnu ? querySeoulLotLines(parcel.pnu).catch(() => null) : Promise.resolve(null),
          queryRecentSeoulBulkGosi(KNOWN_BULK_NOS, "2025-01-01").catch(() => []),
          lot.zoneName ? querySeoulPlanTextRules(lot.zoneName, async (d) => { const { extractDocumentText } = await import("../../../lib/server/document-parser"); return (await extractDocumentText(d, "pdf", 400_000)).text; }).catch(() => null) : Promise.resolve(null),
        ]);
        return { ...lot, lines, recentBulkGosi, planRules };
      })
      .catch((e) => { errors.push("서울도시공간포털 지구단위계획 조회 실패: " + (e instanceof Error ? e.message : "")); return null; })
    : Promise.resolve(null);
  // LH 매입제외 ④·⑤: 주유소·충전소·화장장·사격장·숙박·위락시설 근접 여부
  const nearbyPromise = vworldKey && location?.x && location?.y
    ? checkNearbyFacilities(Number(location.x), Number(location.y), parcel?.bbox ?? null, vworldKey, request.nextUrl.origin).catch(() => null)
    : Promise.resolve(null);
  // 토지이음 '다른 법령에 따른 지역·지구' 원문 (위탁고도 등 상세) — 서버에서 막히면 브라우저가 채운다
  const eumTextPromise = parcel?.pnu ? fetchEumDesignationText(parcel.pnu).catch(() => null).then((t) => t ?? fetchEumDesignationText(parcel!.pnu!).catch(() => null)) : Promise.resolve(null);

  // "독산동 151-10"처럼 시·도를 생략한 입력도 VWorld가 돌려준 전체 지번주소로 관할 지자체·LH 본부를 판정한다.
  // VWorld 지번주소가 '남양읍 남양리 2000'처럼 시·도 없이 오면 입력 주소를 쓴다(관할 지자체 오판 방지).
  const fullAddress = location?.parcelAddress && location.parcelAddress.trim().split(/\s+/).length >= 3 && /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주)/.test(location.parcelAddress.trim()) ? location.parcelAddress.trim() : address;
  const parcels: ParcelReview[] = [{ inputAddress: address, location, parcel, landUse, errors: [] }];
  const rawAdditional = Array.isArray(body?.parcelAddresses) ? body.parcelAddresses : [];
  if (rawAdditional.some(item => typeof item !== "string")) return NextResponse.json({error:"합필 대상 주소는 문자열 목록이어야 합니다."},{status:400});
  const additionalAddresses = normalizeAssemblyAddresses(fullAddress, rawAdditional);
  if (additionalAddresses.length > MAX_EXTRA_PARCELS) return NextResponse.json({error:`합필은 대표 필지를 포함해 최대 ${MAX_EXTRA_PARCELS + 1}필지까지 검토할 수 있습니다. 현재 추가 필지 ${additionalAddresses.length}개입니다.`},{status:400});
  const inspectAdditionalParcel = async (parcelAddress: string): Promise<ParcelReview> => {
    if (!vworldKey) return { inputAddress: parcelAddress, location: null, parcel: null, landUse: [], errors: ["VWorld API 키가 없어 필지를 조회하지 못했습니다."] };
    try {
      const additionalLocation = await geocode(parcelAddress, vworldKey, request.nextUrl.origin);
      const [additionalUse, cadastral] = await Promise.all([
        getLandUse(additionalLocation.x, additionalLocation.y, vworldKey, request.nextUrl.origin),
        getParcelInfo(additionalLocation.x, additionalLocation.y, vworldKey, request.nextUrl.origin),
      ]);
      // 토지이용 조회가 일시 실패하면 한 번 더 시도
      const use = additionalUse.errors.length ? await getLandUse(additionalLocation.x, additionalLocation.y, vworldKey, request.nextUrl.origin).catch(() => additionalUse) : additionalUse;
      return { inputAddress: parcelAddress, location: additionalLocation, parcel: cadastral, landUse: use.items, errors: use.errors };
    } catch (error) {
      return { inputAddress: parcelAddress, location: null, parcel: null, landUse: [], errors: [error instanceof Error ? error.message : "필지 조회 실패"] };
    }
  };
  // Limit concurrent VWorld calls; a 20-parcel request could otherwise fan out
  // hundreds of national spatial API calls and cause rate limiting.
  const additionalReviews: ParcelReview[] = [];
  for (let offset = 0; offset < additionalAddresses.length; offset += 5) {
    const batch = await Promise.all(additionalAddresses.slice(offset, offset+5).map(inspectAdditionalParcel));
    additionalReviews.push(...batch);
  }
  parcels.push(...additionalReviews);
  if (additionalReviews.length) {
    landUse = parcels.flatMap((item) => item.landUse).filter((item, index, all) => all.findIndex((candidate) => `${candidate.category}-${candidate.name}` === `${item.category}-${item.name}`) === index);
    const seenPnus = new Set<string>();
    let duplicatePnu = false;
    for (const item of parcels) {
      const pnu = item.parcel?.pnu;
      if (pnu) {
        if (seenPnus.has(pnu)) { duplicatePnu = true; item.errors.push("이미 포함된 동일 PNU 필지"); }
        seenPnus.add(pnu);
      }
    }
    const mainMunicipality = localGovernmentFromAddress(fullAddress);
    const mixedJurisdiction = parcels.some(item => localGovernmentFromAddress(item.location?.parcelAddress ?? item.location?.address ?? item.inputAddress) !== mainMunicipality);
    if (duplicatePnu) errors.push("합필 대상 필지 중 동일 PNU가 중복되므로 면적을 합산할 수 없습니다.");
    if (mixedJurisdiction) errors.push("서로 다른 시·군·구 필지가 포함되어 관할 지자체·LH 인수기준을 일괄 적용할 수 없습니다.");
    const failedParcels = additionalReviews.filter((item) => item.errors.length);
    if (failedParcels.length) errors.push(`복수 필지 ${failedParcels.length}개 일부 조회 실패`);
    // 지적도형 환산면적 대신 필지별 토지대장 면적(토지특성정보)으로 교체 — 전부 확보되면 공식 합계로 본다
    let officialAll = false;
    if (vworldKey && !duplicatePnu) {
      const official = await Promise.all(parcels.map((item) => item.parcel?.pnu
        ? landCharacteristics(item.parcel.pnu, vworldKey, request.nextUrl.origin).then((l) => l?.officialArea ?? null).catch(() => null)
        : Promise.resolve(null)));
      officialAll = official.every((v) => v !== null && v > 0);
      if (officialAll) parcels.forEach((item, i) => { if (item.parcel) item.parcel = { ...item.parcel, area: official[i]!, approximate: false, source: "토지대장 면적 (VWorld 토지특성정보)" }; });
    }
    // 면적 합산은 필지별 면적이 모두 있으면 가능 (토지이용 조회 오류는 별도 오류로 표시)
    if (!duplicatePnu && !mixedJurisdiction && parcels.every((item) => item.parcel?.area && item.parcel.area > 0 && item.location)) {
      parcel = {
        area: Math.round(parcels.reduce((sum, item) => sum + (item.parcel?.area ?? 0), 0) * 10) / 10,
        landCategory: [...new Set(parcels.map((item) => item.parcel?.landCategory).filter(Boolean))].join(" · ") || null,
        pnu: null,
        source: officialAll ? "토지대장 면적 합계 (VWorld 토지특성정보, 필지별)" : "복수 필지 개별 조회 합계",
        approximate: parcels.some((item) => item.parcel?.approximate),
        bbox: undefined,
      };
    } else {
      // Never leak the primary parcel area into a supposedly combined feasibility study.
      parcel = null;
    }
  }
  // 단일 필지도 지적도형 환산면적이면 토지대장 면적으로 교체 (규모검토는 공부상 면적 기준)
  if (!additionalReviews.length && parcel?.pnu && parcel.approximate && vworldKey) {
    const official = await landCharacteristics(parcel.pnu, vworldKey, request.nextUrl.origin).then((l) => l?.officialArea ?? null).catch(() => null);
    if (official && official > 0) parcel = { ...parcel, area: official, approximate: false, source: "토지대장 면적 (VWorld 토지특성정보)" };
  }

  const zoneNames = [...new Set(landUse.filter((item) => item.category === "용도지역").map((item) => item.name))];
  const mixedUseZones = zoneNames.length > 1;
  const planningStandards = mixedUseZones ? null : findZoningStandard(zoneNames);
  const districtPlan = landUse.some((item) => item.code === "LT_C_UPISUQ161" || item.name.includes("지구단위계획"));
  const localGovernment = lawGovernmentFromAddress(fullAddress);
  const districtForLh = localGovernment.split(/\s+/).filter(Boolean).at(-1) ?? "";
  const lhNoticePromise = findLatestLhPurchaseNotice(districtForLh, localGovernment)
    .then((notice) => ({ notice, error: null as string | null }))
    .catch((error: unknown) => ({ notice: null, error: error instanceof Error ? error.message : "LH 공고 조회 실패" }));
  // 토지이음 고시정보에서 지구단위계획(·노후계획도시 정비) 결정고시를 직접 찾아 고시문·첨부를 읽는다.
  const eumPromise = siteFactsPromise.then(async (facts) => {
    const designations = facts.designations ?? [];
    const inPlan = districtPlan || designations.some((d) => /지구단위계획/.test(d.name) && d.conflict !== "접함");
    const renewal = NEW_TOWN_HINT.test(fullAddress) || designations.some((d) => /정비구역|정비예정|노후계획도시/.test(d.name));
    if (!inPlan && !renewal) return null;
    const pnu = parcel?.pnu ?? null;
    const lotMatch = fullAddress.match(/([가-힣0-9]+(?:동|가|읍|면|리))\s+(?:산\s*)?(\d+(?:-\d+)?)/);
    const tokens = fullAddress.split(/\s+/);
    const gu = tokens.find((t, i) => i > 0 && /구$/.test(t));
    const planNames = [
      ...landUse.filter((l) => /지구단위|택지개발지구/.test(l.name) && l.category !== "용도지역")
        .map((l) => l.name.replace(/\d*택지개발지구|지구단위계획(?:구역)?|\(.*?\)|구역/g, "").replace(/\d+$/, "").trim()),
      // 1기 신도시처럼 구 이름이 곧 계획명이면(분당·일산) 구 우선, 아니면 동 이름(상계·산본) 우선
      ...(() => {
        const plain = gu ? gu.replace(/구$/, "") : "";
        const trimmed = gu ? gu.replace(/[동서]구$/, "") : "";
        const guStem = !NEW_TOWN_HINT.test(plain) && NEW_TOWN_HINT.test(trimmed) ? trimmed : plain; // 일산동구 → 일산, 강동구는 그대로
        const dongStem = lotMatch ? lotMatch[1].replace(/\d*(?:동|가|읍|면|리)$/, "") : "";
        return NEW_TOWN_HINT.test(guStem) ? [guStem, dongStem] : [dongStem, guStem];
      })(),
    ].filter((n) => n.length >= 2);
    const govParts = localGovernment.split(/\s+/).filter(Boolean);
    const agencyHints = [...new Set([govParts.at(-1) ?? "", /(?:특별시|광역시|특별자치시)$/.test(govParts[0] ?? "") ? govParts[0] : ""].filter(Boolean))];
    const ctx = { sggCd: pnu ? pnu.slice(0, 5) : null, dong: lotMatch?.[1] ?? null, lot: lotMatch?.[2] ?? null, planNames: [...new Set(planNames)], renewal, agencyHints };
    let found = await collectEumPlanDocuments(ctx);
    // 구 단위 코드에서 못 찾으면 시 단위(예: 41135 → 41130)로 다시 찾는다.
    if (!found.documents.length && !found.errors.length && ctx.sggCd && !ctx.sggCd.endsWith("0")) found = await collectEumPlanDocuments({ ...ctx, sggCd: ctx.sggCd.slice(0, 4) + "0" });
    return found;
  }).catch((error) => ({ documents: [], errors: [error instanceof Error ? error.message : "토지이음 고시 조회 실패"] }));
  // 자동 점검(회귀검토)은 웹검색 크레딧을 쓰지 않도록 끌 수 있다.
  const skipWeb = body?.skipWebSearch === true;
  const webSearchPromise = skipWeb
    ? Promise.resolve({ status: "skipped" as const, provider: null, searchedAt: new Date().toISOString(), results: [], errors: [] } as unknown as Awaited<ReturnType<typeof searchOfficialSources>>)
    : siteFactsPromise.then((facts) => {
    const matches = classifyDesignations(facts.designations ?? []);
    const extraQueries = matches.filter((m) => m.rule?.search).flatMap((m) => m.designations.slice(0, 1).map((d) => `${localGovernment} ${d.name} ${m.rule!.search}`));
    return searchOfficialSources({ address: fullAddress, localGovernment, businessMode: body?.businessMode, regionalOffice: body?.regionalOffice, extraQueries });
  });

  let laws: LawRecord[] = [];
  let ordinances: OrdinanceRecord[] = [];
  const lawSources: string[] = [];
  if (lawOc) {
    const district = localGovernment.split(/\s+/).filter(Boolean).at(-1) ?? localGovernment;
    const metro = localGovernment.split(/\s+/)[0];
    const metropolitan = /(?:특별시|광역시|특별자치시)$/.test(metro);
    const kinds = ["건축 조례", "주차장 설치 및 관리 조례", "도시계획 조례", "경관 조례"];
    // The metropolitan ordinance governs urban planning and commonly parking,
    // while borough-level ordinances can add separate local restrictions.
    // Ask both authorities rather than searching for '서구 도시계획 조례' alone.
    const ordinanceQueries = metropolitan
      ? [
          ...kinds.map(suffix=>({query:`${localGovernment} ${suffix}`,jurisdiction:localGovernment})),
          ...kinds.map(suffix=>({query:`${metro} ${suffix}`,jurisdiction:metro})),
        ]
      : kinds.map(suffix=>({query:`${district} ${suffix}`,jurisdiction:localGovernment}));
    const specialLaws = classifyDesignations((await siteFactsPromise).designations ?? [])
      .flatMap((m) => m.rule ? m.rule.law.split(" · ").map((x) => x.replace(/\s*제\d.*$/, "").trim()) : [])
      .filter((name) => name && !LAW_QUERIES.includes(name) && !/조례/.test(name));
    const [settled, ordinanceSettled] = await Promise.all([
      Promise.allSettled([...LAW_QUERIES, ...new Set(specialLaws)].map((query) => searchLaw(query, lawOc))),
      Promise.allSettled(ordinanceQueries.map(({query,jurisdiction}) => searchOrdinance(query, lawOc, jurisdiction))),
    ]);
    laws = settled.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
    const failures = settled.flatMap((result) => result.status === "rejected"
      ? [result.reason instanceof Error ? result.reason.message : "알 수 없는 오류"]
      : result.value ? [] : ["검색 결과 없음"]);
    if (failures.length) {
      const reasons = [...new Set(failures)];
      errors.push(`국가법령정보센터 ${failures.length}개 조회 실패: ${reasons.join(" / ")}`);
    }
    // 국가법령정보센터 자치법규 검색이 실패(점검·장애·키 없음)한 항목만 행정안전부 자치법규정보시스템(ELIS)으로 다시 찾는다.
    // 국가법령정보센터가 점검 응답을 빈 결과로 돌려주는 경우도 있어, 법령 조회가 실패한 회차에는 '결과 없음'도 ELIS로 다시 확인한다.
    const lawCenterTrouble = settled.some((r) => r.status === "rejected");
    // 결과 없음도 ELIS로 한 번 더 확인한다(주차장·도시계획·건축 조례는 관할에 반드시 있어야 하는 조례).
    const essential = (q: string) => /주차장|도시계획|건축 조례/.test(q);
    const fallbackIdx = ordinanceSettled.flatMap((result, index) =>
      result.status === "rejected" || (!result.value && (lawCenterTrouble || essential(ordinanceQueries[index].query))) ? [index] : []);
    // ELIS는 간헐적으로 응답이 없어 한 번 더 시도한다.
    const elisOnce = (q: string, j: string) => searchOrdinanceElis(q, j).catch(async () => { await new Promise((r) => setTimeout(r, 800)); return searchOrdinanceElis(q, j); });
    const elisSettled = await Promise.allSettled(fallbackIdx.map((index) => elisOnce(ordinanceQueries[index].query, ordinanceQueries[index].jurisdiction).then(async (r) => r ?? (essential(ordinanceQueries[index].query) ? await elisOnce(ordinanceQueries[index].query, ordinanceQueries[index].jurisdiction) : null))));
    const merged: PromiseSettledResult<OrdinanceRecord | null>[] = ordinanceSettled.map((result) => result);
    fallbackIdx.forEach((index, k) => { merged[index] = elisSettled[k]; });
    if (fallbackIdx.length && elisSettled.some((r) => r.status === "fulfilled" && r.value)) lawSources.push(lawCenterTrouble ? "ELIS 자치법규정보시스템(국가법령정보센터 대체)" : "ELIS 자치법규정보시스템(국가법령정보센터 미검색 조례 보완)");
    ordinances = merged.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
    // Optional metro / borough ordinance subjects may not exist locally.
    // A successful 0-result search is not a service failure.
    const ordinanceFailures=merged.flatMap(result=>result.status==="rejected"
      ? [result.reason instanceof Error?result.reason.message:"알 수 없는 오류"] : []);
    if(ordinanceFailures.length)
      errors.push(`관할 자치법규 요청 ${ordinanceFailures.length}건 오류(ELIS 대체 포함): ${[...new Set(ordinanceFailures)].join(" / ")}`);
    else if (fallbackIdx.length && ordinances.length && lawCenterTrouble)
      errors.push(`국가법령정보센터 자치법규 조회 불가 → 자치법규정보시스템(ELIS)에서 ${ordinances.filter((o) => o.source === "elis").length}건 대체 확보`);
    if(!ordinances.length && !ordinanceFailures.length)
      errors.push("관할 도시계획·건축·주차장 조례를 찾지 못해 용적률·건폐율 확정을 보류했습니다.");
  }
  // 규모검토 필요 조문 자동 수집: 국가법령 핵심 조항 + 관할 조례 주제별 조문 (원문 그대로, 적용 판정 없음)
  const collected: CollectedArticle[] = [];
  let nationalArticleCandidates: OrdinanceArticleCandidate[] = [];
  if (lawOc) {
    const targets = laws.filter((item) => NATIONAL_LAWS.includes(item.name) || ["공공주택 특별법 시행령", "주택건설기준 등에 관한 규정"].includes(item.name));
    const results = await Promise.allSettled(targets.map((item) => fetchLawPayload("law", item, lawOc)));
    results.forEach((result, index) => {
      if (result.status !== "fulfilled" || !result.value) return;
      const law = targets[index];
      law.retrievalStatus = "full-text";
      if (["공공주택 특별법 시행령", "주택건설기준 등에 관한 규정"].includes(law.name))
        nationalArticleCandidates.push(...extractOrdinanceArticles(result.value, law.name, law.link));
      for (const target of NATIONAL_ARTICLES.filter((a) => a.law === law.name)) {
        const found = findArticleByNumber(result.value, target.no, target.branch);
        if (found && (!target.title || target.title.test(found.article))) collected.push({ topic: target.label, rowId: target.rowId, title: law.name, url: law.link, effectiveDate: law.enforcementDate, article: found.article, text: found.text.slice(0, 2500), kind: "law" });
      }
    });
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) errors.push(`국가법령 본문 조회 ${failed.length}건 실패`);
    nationalArticleCandidates = nationalArticleCandidates.slice(0, 120);
  }
  // Reading the official full text is a separate step from finding its title.
  // Keyword matches remain unverified candidates; applicability is NOT inferred.
  let ordinanceArticleCandidates: OrdinanceArticleCandidate[] = [];
  if (lawOc && ordinances.length) {
    // 본문: 국가법령정보센터 레코드는 DRF 본문, 실패하면 같은 조례를 ELIS에서 읽는다. ELIS 레코드는 바로 ELIS.
    const subjectOf = (name: string) => name.includes("주차장") ? "주차장" : name.includes("도시계획") ? "도시계획" : name.replace(/\s+/g, "").endsWith("건축조례") ? "건축" : null;
    const annexNotes: string[] = [];
    const zoneNames = landUse.filter((l) => l.category === "용도지역").map((l) => l.name);
    const readBody = async (ordinance: OrdinanceRecord): Promise<unknown> => {
      const subject = subjectOf(ordinance.name);
      if (ordinance.source === "elis" && ordinance.elis) {
        const got = await fetchOrdinanceElis(ordinance.elis.alrNo, ordinance.elis.histNo, undefined, subject, zoneNames);
        ordinance.elis.histNo = got.histNo;
        ordinance.link = got.link;
        ordinance.enforcementDate = got.enforcementDate ?? ordinance.enforcementDate;
        annexNotes.push(...got.annexErrors);
        return got.payload;
      }
      let payload: unknown;
      try {
        payload = await fetchLawPayload("ordin", ordinance, lawOc);
      } catch (error) {
        const alt = await searchOrdinanceElis(ordinance.name, ordinance.localGovernment ?? localGovernment).catch(() => null);
        if (!alt?.elis) throw error;
        const got = await fetchOrdinanceElis(alt.elis.alrNo, alt.elis.histNo, undefined, subject, zoneNames);
        Object.assign(ordinance, { source: "elis", elis: { alrNo: alt.elis.alrNo, histNo: got.histNo }, link: got.link, enforcementDate: got.enforcementDate ?? ordinance.enforcementDate });
        if (!lawSources.length) lawSources.push("ELIS 자치법규정보시스템(국가법령정보센터 대체)");
        annexNotes.push(...got.annexErrors);
        return got.payload;
      }
      // 국가법령정보센터 본문은 별표가 파일 링크뿐인 경우가 많다 → 주차장(설치기준)·건축(대지안의 공지)·도시계획(용도지역 건축제한) 조례는 ELIS 별표(HWP)를 읽어 붙인다.
      if (subject === "주차장" || subject === "건축" || subject === "도시계획") {
        try {
          const alt = await searchOrdinanceElis(ordinance.name, ordinance.localGovernment ?? localGovernment);
          if (alt?.elis) {
            const got = await fetchOrdinanceElis(alt.elis.alrNo, alt.elis.histNo, undefined, subject, zoneNames);
            annexNotes.push(...got.annexErrors);
            if (got.payload.별표.length) return { ...(payload as object), ELIS별표: got.payload.별표 };
          }
        } catch { /* 별표 보강 실패는 본문 사용에 지장 없음 */ }
      }
      return payload;
    };
    const detailResults = await Promise.allSettled(ordinances.map(readBody));
    const detailErrors = detailResults.flatMap((result) => result.status === "rejected"
      ? [result.reason instanceof Error ? result.reason.message : "자치법규 원문 요청 오류"]
      : []);
    if (detailErrors.length) errors.push(`자치법규 본문 조회 ${detailErrors.length}건 실패: ${[...new Set(detailErrors)].join(" / ")}`);
    if (annexNotes.length) errors.push(`조례 별표 일부를 읽지 못함: ${[...new Set(annexNotes)].slice(0, 3).join(" / ")}`);
    detailResults.forEach((result, index) => {
      if (result.status !== "fulfilled" || !result.value) return;
      const ordinance = ordinances[index];
      ordinance.retrievalStatus = "full-text";
      ordinanceArticleCandidates.push(...extractOrdinanceArticles(result.value, ordinance.name, ordinance.link));
      const subject = subjectOf(ordinance.name);
      for (const topic of ORDINANCE_TOPICS.filter((t) => t.ordinance === subject)) {
        for (const found of findArticlesByKeyword(result.value, topic.terms, 2)) {
          if (collected.some((c) => c.title === ordinance.name && c.article === found.article && c.rowId === topic.rowId)) continue;
          collected.push({ topic: topic.label, rowId: topic.rowId, title: ordinance.name, url: ordinance.link, effectiveDate: ordinance.enforcementDate, article: found.article, text: found.text.slice(0, 2500), kind: "ordinance" });
        }
      }
      // 국가법령정보센터 본문의 별표 PDF 링크 → 부록 '원본 이미지판'에 사용
      const annexPdf = new Map<string, string>();
      const walk = (v: unknown, depth = 0): void => {
        if (!v || typeof v !== "object" || depth > 8) return;
        if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
        const o = v as Record<string, unknown>;
        const no = String(o["별표번호"] ?? "").replace(/^0+/, "");
        const link = Object.entries(o).find(([k, val]) => /PDF/i.test(k) && /링크|Link|URL/i.test(k) && typeof val === "string" && val)?.[1] as string | undefined;
        if (no && link) annexPdf.set(no, link.startsWith("http") ? link : `https://www.law.go.kr${link}`);
        Object.values(o).forEach((x) => walk(x, depth + 1));
      };
      walk(result.value);
      if (annexPdf.size) for (const c of collected) {
        if (c.title !== ordinance.name || !c.article.startsWith("별표")) continue;
        const no = c.article.match(/별표\s*(\d+)/)?.[1];
        if (no && annexPdf.has(no)) c.pdfUrl = annexPdf.get(no);
      }
      // ELIS에서 읽은 별표(HWP 등)는 키워드 개수 제한 없이 원문 전체를 붙인다.
      const payload = result.value as { 별표?: Array<Record<string, string>>; ELIS별표?: Array<Record<string, string>> };
      for (const annex of [...(payload.별표 ?? []), ...(payload.ELIS별표 ?? [])]) {
        if (!annex?.별표내용) continue;
        const rowId = subject === "주차장" ? "park.ordinance" : subject === "건축" ? "bld.setback" : subject === "도시계획" ? "plan.use" : null;
        if (!rowId) continue;
        // 도시계획 조례 별표는 대상지 용도지역 것만 (예: 준공업지역 → 별표 12·17), 건축 조례는 대지 안의 공지만
        const annexTitle = String(annex.별표제목 ?? "").replace(/\s+/g, "");
        // 상업지역이면 '주거복합건물 용도비율·용적률' 별표(서울 별표 16 등)도 함께 읽는다
        const commercialSite = landUse.some((l) => l.category === "용도지역" && /상업지역/.test(l.name));
        const mixedAnnex = commercialSite && /주거복합/.test(annexTitle);
        if (subject === "도시계획" && !mixedAnnex && !landUse.some((l) => l.category === "용도지역" && annexTitle.includes(l.name.replace(/\s+/g, "")))) continue;
        if (subject === "건축" && !/대지안?의공지/.test(annexTitle)) continue;
        const article = `별표 ${annex.별표번호} · ${annex.별표제목.replace(/^\[별표\s*\d+\]\s*/, "")}`;
        if (collected.some((c) => c.title === ordinance.name && c.article === article)) continue;
        collected.push({ topic: "조례 별표", rowId, title: ordinance.name, url: ordinance.link, effectiveDate: ordinance.enforcementDate, article, text: annex.별표내용.slice(0, 12000), kind: "ordinance" });
      }
    });
  }
  const webSearch = await webSearchPromise;
  const [discoveredDocuments, eumDocuments] = await Promise.all([
    collectOfficialDocuments(webSearch.results, localGovernment, fullAddress),
    eumPromise,
  ]);
  // 토지이음 고시를 우선 근거로 두고, 웹검색 문서는 분석 성공한 것만 덧붙인다(토지이음 고시를 찾았을 때).
  const eumDocs = eumDocuments?.documents ?? [];
  const eumSeqs = new Set(eumDocs.map((d) => d.sourceUrl.match(/seq=(\d+)/)?.[1]).filter(Boolean));
  // 웹검색 문서 관련성: 지구단위계획은 대상지 동명·구역명이 제목/본문에 있는 것만, LH 공고는 올해·작년 것만(반지하·공사비연동 등 다른 유형 제외)
  const siteDong = (fullAddress.match(/([가-힣0-9]+(?:동|읍|면|리|가))\s+(?:산\s*)?\d/) ?? [])[1] ?? "";
  const planNames = (landUse ?? []).filter((l) => /지구단위|택지|정비|역세권/.test(l.name)).map((l) => l.name.replace(/\s*(지구단위계획구역|구역|지구)$/, ""));
  const thisYear = new Date().getFullYear();
  const relevantPlan = (d: (typeof discoveredDocuments.documents)[number]) => {
    const hay = (d.title + " " + (d.preview ?? "") + " " + ((d as { text?: string }).text ?? "")).replace(/\s+/g, "");
    return (!!siteDong && hay.includes(siteDong)) || planNames.some((n) => n.length >= 2 && hay.includes(n.replace(/\s+/g, "")));
  };
  const webDocs = discoveredDocuments.documents.filter((d) => {
    if (d.kind === "lh-notice") {
      const yr = Number((d.title.match(/(20\d{2})년/) ?? [])[1]);
      return (!yr || yr >= thisYear - 0) && !/반지하|지하층|공사비\s*연동/.test(d.title);
    }
    if (d.kind !== "district-plan") return true;
    if (!relevantPlan(d)) return false;
    const seq = d.sourceUrl.match(/gvGosiDet\.jsp\?[^#]*seq=(\d+)/)?.[1];
    if (seq && eumSeqs.has(seq)) return false;
    return !eumDocs.length || d.status === "analyzed";
  });
  const officialDocuments = {
    ...discoveredDocuments,
    documents: [...eumDocs, ...webDocs],
    errors: [...(eumDocuments?.errors ?? []).map((e) => "토지이음 고시: " + e), ...discoveredDocuments.errors.filter((e) => webDocs.some((d) => e.startsWith(d.title)))],
    totalCandidates: eumDocs.reduce((n, d) => n + d.candidates.length, 0) + webDocs.reduce((n, d) => n + d.candidates.length, 0),
  };
  const lhNoticeResult = await lhNoticePromise;
  // The live LH board search can miss closed South notices or an abbreviated
  // municipality list. Fall back only to a municipality-matched, exact official
  // PDF and ZIP in the verified archival catalog. Never inherit detailed rules.
  const regionalArchivedNotice = findLhPurchaseNotice(fullAddress);
  const archivedNoticeOpen = regionalArchivedNotice ? noticeIsOpen(regionalArchivedNotice, koreaLocalDay()) : false;
  const archivalNotice = regionalArchivedNotice ? {
    id: new URL(regionalArchivedNotice.noticeUrl).searchParams.get("pchPanSn") ?? regionalArchivedNotice.id,
    title: regionalArchivedNotice.title + (archivedNoticeOpen ? " (공고기간 내 · 지역별 자격 별도확인)" : " (접수 종료 · 기준 참고용)"),
    url: regionalArchivedNotice.noticeUrl,
    pdfUrl: regionalArchivedNotice.noticePdfUrl,
    guideUrl: regionalArchivedNotice.guidelineZipUrl,
    publishedAt: regionalArchivedNotice.publishedAt.replaceAll("-", "."),
    closesAt: regionalArchivedNotice.closeDate.replaceAll("-", "."),
    matchedDistrict: districtForLh,
    official: true as const,
    isCurrent: archivedNoticeOpen,
    rules: null,
    textAnalysisStatus: "not-extracted" as const,
    warnings: [
      "LH 공식 지역본부 공고 PDF/ZIP를 확인한 참고자료입니다. 이 필지의 LH 실제 매입 적합성 또는 시·군별 세부 공고 포함은 미확인.",
      archivedNoticeOpen ? "접수기간 중이어도 가구유형·매입가능 지역·완화조건은 원문 검토 대상입니다."
        : regionalArchivedNotice.closeDate+" 접수 종료: 이 공고를 신규 신청에 자동 적용할 수 없습니다.",
      regionalArchivedNotice.revisionNote,
    ],
  } : null;
  const lhNotice = lhNoticeResult.notice ?? archivalNotice;
  // 국토계획법 시행령 일반 상한은 참고값이다. 필지 적용 수치는 클라이언트 법규검토표에서
  // 조례 조문 추출·검증 근거 라이브러리·검토자 확인을 거쳐서만 확정된다.
  const resolvedPlanningStandards = planningStandards;
  const siteFacts = await siteFactsPromise;
  const transit = await transitPromise;
  const ground = await groundPromise;
  const eumDesignationText = await eumTextPromise;
  const nearbyFacilities = await nearbyPromise;
  const seoulDistrictPlan = await seoulPlanPromise;
  if (!dataKey) missing.push("DATA_GO_KR_API_KEY");
  if (lhNoticeResult.error) errors.push("LH 지역별 공식 공고 조사: " + lhNoticeResult.error);
  if (webSearch.status === "not-configured") missing.push("BRAVE_SEARCH_API_KEY");
  if (webSearch.status === "failed") errors.push(`공식 웹 후속검색 실패: ${webSearch.errors.join(" / ")}`);

  return NextResponse.json({
    status: laws.length || ordinances.length || landUse.length || location ? "partial" : "integration-required",
    reviewStage: "source-discovery",
    sourceDiscoveryComplete: missing.length === 0 && errors.length === 0,
    applicationAssessmentComplete: false,
    checkedAt: new Date().toISOString(),
    location,
    landUse,
    parcel,
    planningStandards: resolvedPlanningStandards,
    // VWorld 지구단위계획 레이어가 비어도 토지이용계획에 '지구단위계획구역(포함·저촉)'이 있으면 구역으로 본다.
    districtPlan: districtPlan || (siteFacts.designations ?? []).some((d) => /지구단위계획/.test(d.name) && d.conflict !== "접함"),
    mixedUseZones,
    parcels,
    laws,
    ordinances,
    ordinanceArticleCandidates,
    nationalArticleCandidates,
    collected,
    siteFacts,
    transit,
    ground,
    eumDesignationText,
    nearbyFacilities,
    seoulDistrictPlan,
    // C1 use restriction is sourced to the 2026 LH guideline and user-
    // confirmed C1 map placement. It does NOT assert an official C1-2 sublot.
    ruleFindings: [],
    webSearch,
    officialDocuments,
    lhNotice,
    missing,
    deployEnv: process.env.VERCEL_ENV ?? null,
    lawSources,
    errors,
    unresolved: [
      ordinances.length ? "관할 조례 일반 수치와 별개로 지구단위계획·주거복합 별표·특례 적용 여부 검토 필요" : "관할 지자체 건축·주차장 조례 원문",
      ...(mixedUseZones ? ["복수 필지 혼합 용도지역별 적용면적 및 규제 분리"] : []),
      officialDocuments.documents.some((item) => item.kind === "district-plan" && item.status === "analyzed")
        ? "지구단위계획 관련 문서를 추출했지만 해당 필지·획지별 결정도서와 변경고시 검증 필요"
        : "지구단위계획 결정도서 및 시행지침 원문 확보 필요",
      lhNotice?.rules || officialDocuments.documents.some((item) => item.kind === "lh-notice" && item.status === "analyzed")
        ? "LH 관련 문서를 추출했지만 해당 지역본부·공급유형·공고 연도와 인수기준 대조 필요"
        : "해당 연도 LH 지역본부 매입공고 원문 확보 필요",
      "일조·인동거리·소방활동공간 배치 검토",
    ],
  });
}
