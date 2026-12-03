import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { OVERVIEW_TEMPLATE_BASE64 } from "../../../../lib/templates/overview-template";
import type { OverviewSheet } from "../../../../lib/report/detailed-overview";
import { FormulaEvaluator, type Scalar } from "../../../../lib/report/formula-eval";

export const runtime = "nodejs";

/** 상세 개요표: 실무 양식 템플릿에 대안별 값을 채워 대안마다 한 시트로 내려준다. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { sheets?: OverviewSheet[] } | null;
  const sheets = (body?.sheets ?? []).slice(0, 12);
  if (!sheets.length) return NextResponse.json({ error: "출력할 대안이 없습니다." }, { status: 400 });
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(OVERVIEW_TEMPLATE_BASE64, "base64") as unknown as ArrayBuffer);
    const template = wb.worksheets[0];
    const used = new Set<string>();
    sheets.forEach((sheet, i) => {
      let name = sheet.name || `대안${i + 1}`;
      while (used.has(name)) name = name.slice(0, 26) + "_" + (i + 1);
      used.add(name);
      const ws = wb.addWorksheet(name);
      // 양식 복사: 열 너비·행 높이·병합·서식·인쇄영역 (exceljs: getter는 merges, setter는 mergeCells)
      const model = template.model as unknown as Record<string, unknown>;
      ws.model = { ...model, mergeCells: model.merges, name } as unknown as typeof ws.model;
      ws.name = name;
      ws.pageSetup = { ...template.pageSetup, printArea: "A1:AB68" };
      for (const [addr, value] of Object.entries(sheet.cells)) {
        const cell = ws.getCell(addr);
        cell.value = value === null ? null : value;
      }
      // 비고 칸은 줄바꿈 표시
      const remark = ws.getCell("C48");
      remark.alignment = { ...(remark.alignment ?? {}), wrapText: true, vertical: "top", horizontal: "left" };
      remark.font = { ...(remark.font ?? {}), size: 9 };
      fillCachedResults(ws);
    });
    wb.removeWorksheet(template.id);
    wb.calcProperties = { fullCalcOnLoad: true };
    // 원본 양식의 창 위치(xWindow 28680 = 보조 모니터)가 남아 있으면 엑셀이 화면 밖에 창을 띄워 빈 화면만 보인다 → 기본 위치로
    wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];
    for (const w of wb.worksheets) w.views = [{ state: "normal", showGridLines: false, zoomScale: 55, zoomScaleNormal: 55, activeCell: "A1" } as ExcelJS.WorksheetView];
    const buffer = await fixForExcel(await wb.xlsx.writeBuffer() as ArrayBuffer);
    return new NextResponse(new Uint8Array(buffer), {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": "attachment; filename=overview.xlsx" },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "개요표 생성 실패" }, { status: 500 });
  }
}

/** 산식 결과를 미리 계산해 캐시값으로 넣는다 — 엑셀 재계산 전(미리보기·모바일·보호된 보기)에도 값이 보이도록. 엑셀은 열 때 다시 계산한다. */
function fillCachedResults(ws: ExcelJS.Worksheet) {
  const raw = new Map<string, Scalar>();
  const formulaCells: ExcelJS.Cell[] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value as unknown;
      if (v && typeof v === "object" && "formula" in (v as object)) {
        raw.set(cell.address, "=" + (v as { formula: string }).formula);
        formulaCells.push(cell);
      } else if (v && typeof v === "object" && "richText" in (v as object)) {
        raw.set(cell.address, (v as { richText: { text: string }[] }).richText.map((r) => r.text).join(""));
      } else if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") {
        raw.set(cell.address, v);
      }
    });
  });
  const ev = new FormulaEvaluator({ get: (a) => raw.get(a) });
  for (const cell of formulaCells) {
    const result = ev.value(cell.address);
    const formula = (cell.value as { formula: string }).formula;
    cell.value = { formula, result: result as ExcelJS.CellFormulaValue["result"] } as ExcelJS.CellFormulaValue;
  }
}

/**
 * exceljs 출력 중 엑셀이 "읽을 수 없는 내용"으로 복구(시트 내용 삭제)하는 부분 교정.
 * - sheetPr 자식 순서: 스키마는 tabColor → outlinePr → pageSetUpPr (exceljs는 pageSetUpPr를 먼저 씀)
 * - 수식 없는 빈 t="str" 셀(원본 양식 잔여 하이퍼링크 칸) 제거, 잔여 하이퍼링크 제거
 */
async function fixForExcel(buf: ArrayBuffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf);
  for (const name of Object.keys(zip.files)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      let xml = await zip.file(name)!.async("string");
      xml = xml.replace(/<sheetPr>(.*?)<\/sheetPr>/, (_m, inner: string) => {
        const pick = (tag: string) => (inner.match(new RegExp(`<${tag}\\b[^>]*?(?:/>|>.*?</${tag}>)`)) ?? [""])[0];
        return `<sheetPr>${pick("tabColor")}${pick("outlinePr")}${pick("pageSetUpPr")}</sheetPr>`;
      });
      xml = xml.replace(/<hyperlinks>.*?<\/hyperlinks>/g, "");
      xml = xml.replace(/<c r="([A-Z]+\d+)"([^>]*?) t="str">(?:<v\/>|<v><\/v>)<\/c>/g, '<c r="$1"$2/>');
      zip.file(name, xml);
    }
    if (/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(name)) {
      let rels = await zip.file(name)!.async("string");
      rels = rels.replace(/<Relationship [^>]*relationships\/hyperlink"[^>]*\/>/g, "");
      zip.file(name, rels);
    }
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
