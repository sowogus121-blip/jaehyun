import type { LhNotice } from "./server/lh-notice";
import type { CollectedArticle } from "./review/collect-topics";
import type { SiteFacts } from "./server/site-facts";
export type BusinessMode = "direct" | "purchase" | "other" | "undecided";
export type EvidenceStatus = "verified" | "user" | "unknown" | "review";
export type ParkingMode = "self" | "mechanical";
export type UseType = "apartment" | "officetel";
export type LhSupplyType = "undecided" | "newlywed" | "youth" | "general" | "senior";
export type ParkingRelaxationStatus = "not-reviewed" | "conditional" | "approved" | "rejected";
export type AlternativeEligibilityStatus = "eligible" | "conditional" | "ineligible" | "unknown";

export interface ProjectInput {
  projectName: string;
  address: string;
  multipleParcels: boolean;
  parcelList: string;
  province: string;
  district: string;
  zone: string;
  districtPlan: boolean;
  businessMode: BusinessMode;
  lhSupplyType: LhSupplyType;
  regionalOffice: string;
  userPlanNotes: string;
  siteArea: number;
  /** Optional separately verified/screened housing plot used for massing (gross project area stays in siteArea). */
  massingSiteArea?: number;
  /** Whole-block dwelling cap; site-specific 50/115 uses conditional plan approval. */
  maxHomes?: number;
  buildableSiteRatio: number;
  siteWidth: number;
  siteDepth: number;
  roadWidth: number;
  buildingCoverageRatio: number;
  baseFar: number;
  /** Percent commercial non-housing floors; 0 for projects with no verified site-specific split. */
  commercialMixShare: number;
  relaxedFar: number;
  useRelaxedFar: boolean;
  maxFloors: number;
  maxHeight: number;
  landscapeRatio: number;
  floorPlateRatio: number;
  basementCoverageRatio: number;
  selfParkingAreaPerCar: number;
  mechanicalAreaPerCar: number;
  apartmentParkingRatio: number;
  officetelParkingRatio: number;
  lhApartmentParkingRatio: number;
  lhOfficetelParkingRatio: number;
  specialParkingEnabled: boolean;
  specialParkingApproval: ParkingRelaxationStatus;
  purchaseAgreementConfirmed: boolean;
  specialParkingUseScopeConfirmed: boolean;
  specialParkingLhConfirmed: boolean;
  specialParkingLocationConfirmed?: boolean; // 청년형 역/대학 출구 500m 검증
  lhParkingRatioVerified: boolean;
  mechanicalAllowed: boolean;
  mechanicalMaxRatio: number;
  apartmentEfficiency: number; // percent: default 75
  officetelEfficiency: number; // 계약면적 대비 전용률: 45%
  officetelFarEfficiency?: number; // 지상층 전용률 가정: 70%, 이전 저장본 호환 optional
  apartmentFloorHeight: number;
  officetelFloorHeight: number;
}

export interface AlternativeDefinition {
  id: "A-1" | "A-2" | "B-1" | "B-2";
  name: string;
  shortName: string;
  useType: UseType;
  parkingMode: ParkingMode;
  exclusiveArea: number;
  efficiency: number;
}

export interface FacilityResult {
  name: string;
  required: boolean;
  basis: string;
  area: number;
  location: "지상" | "지하" | "지상·지하";
  farIncluded: boolean;
}

export interface ParkingResult {
  originalLegalRatio: number;
  originalLegalCount: number;
  legalRatio: number;
  lhRatio: number;
  lhRequirementVerified: boolean;
  appliedRatio: number;
  legalCount: number;
  lhCount: number;
  relaxedRatio: number | null;
  relaxedCount: number | null;
  fallbackCount: number;
  conditionalCount: number | null;
  finalCount: number;
  selfCount: number;
  mechanicalCount: number;
  accessibleCount: number;
  evCount: number;
  area: number;
  basementFloors: number;
  specialApplied: boolean;
  specialEligible: boolean;
  relaxationStatus: ParkingRelaxationStatus;
  status: EvidenceStatus;
}

export interface CalculationContext {
  planningEvidence: EvidenceStatus;
  usePermissions: Record<UseType, AlternativeEligibilityStatus>;
  lhPurchaseEligibility: Record<UseType, AlternativeEligibilityStatus>;
  mechanicalParkingEligibility: AlternativeEligibilityStatus;
  /** Independently sourced municipal upper bound; restricts an LH or user parking percentage. */
  municipalMechanicalMaxPercent?: number;
  municipalMechanicalMinStalls?: number;
  municipalApartmentMechanicalExcluded?: boolean;
  municipalOfficeMinGrossOrFloors?: {grossSqm:number;floors:number};
  municipalMechanicalSource?: string;
  /** Actual notice identification and date are a prerequisite for quantitative LH screening. */
  regionalLhNoticeId?: string|null;
  regionalLhNoticeSource?: string;
  lhPurchaseMechanicalRestrictedToOfficetelOrUrban?: boolean;
  /** Maximum mechanical-stall share from the exact verified LH notice; undefined when unverified. */
  lhPurchaseMechanicalMaxPercent?: number;
  lhCommunityMinimumHomes?: number;
  lhCommunitySqmPerHome?: number;
}

export interface AlternativeResult {
  definition: AlternativeDefinition;
  grossAreaPerUnit: number;
  farGrossAreaPerUnit: number;
  residentialFarArea: number;
  nonResidentialFarArea: number;
  maxBuildableArea: number;
  plannedBuildingArea: number;
  farLimitArea: number;
  farCountedArea: number;
  aboveGroundArea: number;
  belowGroundArea: number;
  totalFloorArea: number;
  residentialExclusiveArea: number;
  residentialCommonArea: number;
  amenityArea: number;
  equipmentArea: number;
  parkingArea: number;
  unitCountByFar: number;
  unitCountByEnvelope: number;
  unitCount: number;
  legalMaxFloors: number;
  physicalMaxFloors: number;
  recommendedFloors: number;
  estimatedHeight: number;
  plannedBcr: number;
  plannedFar: number;
  landscapeArea: number;
  facilities: FacilityResult[];
  parking: ParkingResult;
  warnings: string[];
  formulas: string[];
  score: number;
  eligibility: AlternativeEligibilityStatus;
  recommendable: boolean;
  blockingReasons: string[];
  conditionalReasons: string[];
}

export interface UploadedDocument {
  id: string;
  name: string;
  size: number;
  category: string;
  /** Site address at upload time; evidence from another project must not leak into this project. */
  sourceAddress?: string;
  status: "analyzing" | "analyzed" | "failed" | "needs-integration";
  uploadedAt: string;
  analysis?: {
    format: "pdf" | "hwpx" | "docx" | "xlsx" | "txt";
    pageCount: number | null;
    textLength: number;
    preview: string;
    candidates: Array<{
      topic: string;
      quote: string;
      value: number | null;
      unit: string | null;
      verified: false;
    }>;
    warnings: string[];
  };
  error?: string;
}

export interface SiteReviewResult {
  status: "verified" | "partial" | "integration-required";
  reviewStage: "source-discovery" | "content-analysis" | "application-assessment";
  sourceDiscoveryComplete: boolean;
  applicationAssessmentComplete: boolean;
  checkedAt: string;
  location: {
    address: string;
    parcelAddress: string | null;
    x: string;
    y: string;
  } | null;
  landUse: Array<{
    category: string;
    name: string;
    code: string;
    source: string;
    status: "verified";
  }>;
  parcel: {
    area: number | null;
    landCategory: string | null;
    pnu: string | null;
    source: string;
    approximate: boolean;
    bbox?: [number, number, number, number];
  } | null;
  planningStandards: {
    zone: string;
    buildingCoverageRatio: number;
    far: number;
    source: string;
  } | null;
  districtPlan: boolean | null;
  mixedUseZones: boolean;
  parcels: Array<{
    inputAddress: string;
    location: {
      address: string;
      parcelAddress: string | null;
      x: string;
      y: string;
    } | null;
    parcel: {
      area: number | null;
      landCategory: string | null;
      pnu: string | null;
      source: string;
      approximate: boolean;
    } | null;
    landUse: Array<{
      category: string;
      name: string;
      code: string;
      source: string;
      status: "verified";
    }>;
    errors: string[];
  }>;
  laws: Array<{
    name: string;
    promulgationDate: string | null;
    enforcementDate: string | null;
    ministry: string | null;
    link: string;
    retrievalStatus: "metadata-only" | "full-text";
    applicationStatus: "not-assessed" | "applicable" | "not-applicable" | "conditional";
  }>;
  ordinances: Array<{
    name: string;
    localGovernment: string | null;
    promulgationDate: string | null;
    enforcementDate: string | null;
    link: string;
    retrievalStatus: "metadata-only" | "full-text";
    applicationStatus: "not-assessed" | "applicable" | "not-applicable" | "conditional";
  }>;
  nationalArticleCandidates?: Array<{
    sourceTitle: string;
    sourceUrl: string;
    topic: string;
    article: string;
    excerpt: string;
    verified: false;
  }>;
  ordinanceArticleCandidates?: Array<{
    sourceTitle: string;
    sourceUrl: string;
    topic: string;
    article: string;
    excerpt: string;
    fullText?: string;
    verified: false;
  }>;
  /** 규모검토 필요 조문 자동 수집 결과 (원문, 적용 판정 전) */
  collected?: CollectedArticle[];
  /** 대지 현황 자동 수집 (토지특성·인접 도로·건축물대장·인허가) */
  siteFacts?: SiteFacts;
  ruleFindings: Array<{
    id: string;
    topic: string;
    outcome: "applicable" | "not-applicable" | "conditional" | "unresolved";
    value: number | string | null;
    unit: string | null;
    sourceTitle: string;
    article: string | null;
    sourceUrl: string;
    effectiveDate: string | null;
    conditions: string[];
    verified: boolean;
  }>;
  lhNotice?: LhNotice | null;
  webSearch: {
    status: "completed" | "not-configured" | "failed";
    provider: "Brave Search" | null;
    searchedAt: string;
    results: Array<{
      title: string;
      url: string;
      description: string;
      query: string;
      sourceDomain: string;
      official: true;
    }>;
    errors: string[];
  };
  officialDocuments?: {
    checkedAt: string;
    totalCandidates: number;
    analysisComplete: false;
    errors: string[];
    documents: Array<{
      kind: "district-plan" | "lh-notice";
      title: string;
      sourceUrl: string;
      landingPage: string | null;
      status: "analyzed" | "link-only" | "failed";
      format: "pdf" | "hwpx" | "xlsx" | "html" | null;
      /** 토지이음 고시: 고시문 본문·첨부 텍스트 (근거 부록용) */
      text?: string;
      gosiNo?: string;
      gosiDate?: string | null;
      agency?: string;
      siteMention?: boolean;
      attachments?: Array<{ name: string; analyzed: boolean; pages: number | null }>;
      textLength: number;
      pageCount: number | null;
      preview: string;
      candidates: Array<{
        page?: number;
        topic: string;
        quote: string;
        value: number | null;
        unit: string | null;
        verified: false;
      }>;
      warnings: string[];
      siteMatchVerified: false;
      applicable: false;
    }>;
  };
  missing: string[];
  /** Vercel 배포 환경 (production / preview / development) */
  deployEnv?: string | null;
  /** LH 0.3대 특례 입지 자동 판정 (역 출구·대학교 직선거리) */
  transit?: import("./server/transit").TransitCheck | null;
  /** 국가법령정보센터 외 대체 출처 사용 표시 (예: ELIS) */
  lawSources?: string[];
  /** 최신 결정고시 자동 적용 결과 (지구단위계획·산업단지계획 결정조서의 가구·획지와 건축물 결정내용) */
  planDecision?: import("./review/plan-decision").PlanDecision | null;
  /** 대지 지반고 (해발 m, 수치표고모델 추정) */
  ground?: { elevation: number; source: string; url: string } | null;
  /** 토지이음 토지이용계획 '다른 법령에 따른 지역·지구' 원문 (위탁고도 등 상세 포함) */
  eumDesignationText?: string | null;
  /** 서울도시공간포털 지구단위계획 획지 결정내용 (서울 지구단위계획구역) */
  seoulDistrictPlan?: import("./server/seoul-upis").SeoulPlanLot | null;
  /** 대지 주변 위험·혐오·숙박시설 (LH 매입제외 대조, null = 조회 실패) */
  nearbyFacilities?: import("./server/transit").NearbyFacility[] | null;
  errors: string[];
  unresolved: string[];
}

export interface SiteLookupDetails {
  id: string;
  province: string;
  district: string;
  siteArea: number;
  landCategory: string;
  zone: string;
  districtPlan: boolean;
  publicPricePerSqm: number;
  publicPriceBase: string;
  roads: string[];
  planningRoadWidth: number;
  restrictions: string[];
  landscape: string;
  buildingCoverageRatioAssumption: number;
  farAssumption: number;
  source: string;
  confirmedAt: string;
  warnings: string[];
}
