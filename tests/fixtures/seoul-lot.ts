import type { SeoulPlanLot } from "../../lib/server/seoul-upis";

// 서울도시공간포털 UPIS_C_UQ162 실제 응답(천호동 416-3, 2026-11-29 조회)
export const CHEONHO_LOT: SeoulPlanLot = {
  zoneName: "천호·성내 지구단위계획구역", presentSn: "11740UQ161PS202511280001", restrictN: "11000UQ162HJ202511281605",
  stanFar: "800% 이하", permitFar: "880% 이하", maxFar: "법적용적률의 2배 이하", bcr: "60% 이하", top: "120m", lowest: null,
  maxSite: "3,000㎡ 이내", minSite: null, nonuseCode: "1", encuseCode: "B", permissionCode: null, designCode: null,
  nonuseText: "- 해당 용도지역에서 건축할 수 없는 건축물\n- 「주택법 시행령」 제10조 제1항 제1호(도시형 생활주택 중 소형주택)1)\n- 「건축법 시행령」 별표1 제1호의 단독주택\n- 「건축법 시행령」 별표1 제2호의 공동주택(주거용도 이외의 용도와 복합하는 경우 제외)",
  encuseText: " 「건축법 시행령」 별표1 제14호의 업무시설(오피스텔 제외)", permissionText: null, designText: null,
  dataDate: "2025-11-04", decisionDate: "2025-10-02", planCode: "PL001", portalUrl: "https://urban.seoul.go.kr/view/map/main.html",
};

