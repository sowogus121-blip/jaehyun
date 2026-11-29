import ExcelJS from "exceljs";
import JSZip from "jszip";

export type DocumentCandidate = {
  /** 원문 PDF 쪽번호 (찾은 경우) */
  page?: number;
  topic: string;
  quote: string;
  value: number | null;
  unit: string | null;
  verified: false;
};

export type DocumentAnalysis = {
  format: "pdf" | "hwpx" | "docx" | "xlsx" | "txt";
  pageCount: number | null;
  textLength: number;
  preview: string;
  candidates: DocumentCandidate[];
  warnings: string[];
  /** keepText 옵션일 때만: 정규화된 본문 전체 */
  text?: string;
};

const MAX_TEXT = 1_000_000;

function decodeXml(value: string) {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Search the ENTIRE official document for parking passages. The old generic
 * candidate limit of 80 and early-page matches concealed the later parking chapters.
 * This only extracts candidate evidence; no numeric rule is approved by this parser.
 */
export function extractParkingPassages(text:string):DocumentCandidate[]{
  const lines=text.replace(/\r/g,"").split(/\n+/).map(l=>l.trim()).filter(Boolean);
  const matches:DocumentCandidate[]=[];
  const visited=new Set<string>();
  const relevant=/(?:기계식|주차\s*(?:대수|비율|계획|시설|기준|관리)|주차장|0[.]3\s*대|세대당\s*0[.]3|오토발렛|카리프트|승강기\s*방식|공공주택\s*특별법\s*시행령\s*제\s*37\s*조)/i;
  const classify=(v:string)=>{
    if(/0[.]3\s*대|세대당\s*0[.]3|주차기준\s*완화|주차\s*규정\s*완화/.test(v))return "LH 0.3대 주차특례";
    if(/기계식|오토발렛|카리프트|주차타워|승강기\s*방식/.test(v))return "LH 기계식 주차";
    return "LH 주차장 인수·설계기준";
  };
  for(let i=0;i<lines.length;i++){
    if(!relevant.test(lines[i]))continue;
    const text=[lines[Math.max(0,i-1)],lines[i],lines[i+1]??"",lines[i+2]??""].join(" ").replace(/\s+/g," ").trim().slice(0,480);
    if(text.length<12)continue;
    const key=text.replace(/\s+/g,"").slice(0,110);
    if(visited.has(key))continue;
    visited.add(key);
    const number=text.match(/(-?\d+(?:\.\d+)?)\s*(%|퍼센트|대\/세대|대\/호|대|m|미터|층|㎡)/i);
    // Classify the matched row, not a neighboring paragraph; otherwise an
    // adjacent 0.3 clause would incorrectly relabel a mechanical 50% rule.
    matches.push({topic:classify(lines[i]),quote:text,value:number?Number(number[1]):null,unit:number?number[2]:null,verified:false});
    if(matches.length>=45)break;
  }
  return matches;
}

export function extractRuleCandidates(text: string): DocumentCandidate[] {
  const sentences = text.split(/(?<=[다함음]\.|[。!?])|\n+/).map((item) => item.trim()).filter(Boolean);
  const topicPatterns: Array<[string, RegExp]> = [
    ["LH 공급 전용면적", /전용\s*\d+(?:\.\d+)?\s*㎡/],
    ["LH 대상주택 유형", /(?:청년|신혼|신생아|고령자).*?(?:전용|이상|이하|주택)/],
    ["LH 커뮤니티·공용시설", /커뮤니티\s*(?:공간|시설)|주민\s*공동\s*시설|관리사무소/],
    ["LH 기계식 주차", /기계식\s*주차/],
    ["건폐율", /건폐율/],
    ["용적률", /용적률/],
    ["높이", /최고\s*높이|높이\s*제한|최고\s*층수/],
    ["주차", /주차.*(?:대|세대|호)|(?:세대|호)당.*주차/],
    ["조경", /조경\s*(?:면적|비율|기준)/],
    ["허용용도", /허용\s*용도|불허\s*용도|건축할\s*수\s*(?:있는|없는)/],
    ["대지 안의 공지", /대지\s*안의\s*공지/],
    ["일조", /일조|인동\s*거리/],
    ["완화", /완화|인센티브|상한용적률|공공기여/],
    ["LH 매입", /LH|한국토지주택공사|매입약정|매입임대/],
  ];
  const candidates: DocumentCandidate[] = [];
  for (const sentence of sentences) {
    if (sentence.length < 8 || sentence.length > 500) continue;
    for (const [topic, pattern] of topicPatterns) {
      if (!pattern.test(sentence)) continue;
      const number = sentence.match(/(-?\d+(?:\.\d+)?)\s*(%|퍼센트|대\/세대|대\/호|대|m|미터|층|㎡)/i);
      candidates.push({
        topic,
        quote: sentence.slice(0, 480),
        value: number ? Number(number[1]) : null,
        unit: number ? number[2] : null,
        verified: false,
      });
      break;
    }
    if (candidates.length >= 80) break;
  }
  return candidates;
}

/** pdf-parse 기본 출력의 "-- 3 of 12 --" 쪽 구분자로 쪽별 텍스트를 나눈다. */
function splitPageMarkers(text: string): string[] {
  const parts = text.split(/\n?-- \d+ of \d+ --\n?/);
  return parts.length > 1 ? parts.slice(0, -1).concat(parts.at(-1)!.trim() ? [parts.at(-1)!] : []) : [text];
}

/** 인용문이 들어 있는 쪽 번호(1부터). 공백 차이는 무시. */
export function pageOfQuote(pages: string[], quote: string): number | undefined {
  const norm = (v: string) => v.replace(/\s+/g, "");
  const q = norm(quote);
  if (!q || pages.length < 2) return pages.length === 1 ? 1 : undefined;
  for (const len of [40, 24, 14]) {
    const key = q.slice(0, len);
    if (key.length < 8) break;
    const idx = pages.findIndex((p) => norm(p).includes(key));
    if (idx >= 0) return idx + 1;
  }
  return undefined;
}

async function parsePdf(data: Uint8Array) {
  // pdf-parse evaluates pdfjs-dist on import, which accesses DOMMatrix.
  // Import only during PDF extraction so the entire site-review route never
  // crashes at module startup in Vercel's Node.js serverless environment.
  // The worker sets up CanvasFactory before loading PDFParse.
  const { CanvasFactory } = await import("pdf-parse/worker");
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data, CanvasFactory });
  try {
    const result = await parser.getText();
    const pages = Array.isArray((result as { pages?: Array<{ text?: string; num?: number }> }).pages)
      ? (result as { pages: Array<{ text?: string; num?: number }> }).pages.map((p) => String(p.text ?? ""))
      : splitPageMarkers(result.text);
    return { text: result.text, pageCount: result.total || pages.length || null, pages };
  } finally {
    await parser.destroy();
  }
}

async function parseZipXml(data: Uint8Array, format: "hwpx" | "docx") {
  const zip = await JSZip.loadAsync(data);
  const pattern = format === "hwpx" ? /^Contents\/section\d+\.xml$/i : /^word\/document\.xml$/i;
  const files = Object.values(zip.files).filter((entry) => pattern.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!files.length) throw new Error(`${format.toUpperCase()} 본문 XML을 찾지 못했습니다.`);
  const sections = await Promise.all(files.map(async (entry) => decodeXml(await entry.async("text"))));
  return sections.join("\n");
}

async function parseXlsx(data: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data as unknown as ExcelJS.Buffer);
  const lines: string[] = [];
  workbook.eachSheet((sheet) => {
    lines.push(`[시트] ${sheet.name}`);
    sheet.eachRow((row) => {
      const values = row.values as Array<unknown>;
      const text = values.slice(1).map((value) => {
        if (value && typeof value === "object" && "result" in value) return String((value as { result?: unknown }).result ?? "");
        return String(value ?? "");
      }).join(" | ").trim();
      if (text) lines.push(text);
    });
  });
  return lines.join("\n");
}

/** 공식문서 자동수집용: PDF/HWPX 본문 텍스트만 추출 (최대 limit자) */
export async function extractDocumentText(data: Uint8Array, extension: "pdf" | "hwpx", limit = 20_000): Promise<{ text: string; pageCount: number | null }> {
  if (extension === "pdf") {
    const parsed = await parsePdf(data);
    return { text: parsed.text.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim().slice(0, limit), pageCount: parsed.pageCount };
  }
  return { text: (await parseZipXml(data, "hwpx")).replace(/\r/g, "").replace(/[ \t]+/g, " ").trim().slice(0, limit), pageCount: null };
}

export async function parseUploadedDocument(file: File, opts: { keepText?: boolean } = {}): Promise<DocumentAnalysis> {
  if (file.size > 20 * 1024 * 1024) throw new Error("문서 크기는 20MB를 초과할 수 없습니다.");
  const extension = file.name.split(".").pop()?.toLowerCase();
  const data = new Uint8Array(await file.arrayBuffer());
  let text = "";
  let pageCount: number | null = null;
  let pages: string[] = [];
  let format: DocumentAnalysis["format"];
  const warnings: string[] = [];

  if (extension === "pdf") {
    format = "pdf";
    const parsed = await parsePdf(data);
    text = parsed.text;
    pageCount = parsed.pageCount;
    pages = parsed.pages;
  } else if (extension === "hwpx") {
    format = "hwpx";
    text = await parseZipXml(data, "hwpx");
  } else if (extension === "docx") {
    format = "docx";
    text = await parseZipXml(data, "docx");
  } else if (extension === "xlsx") {
    format = "xlsx";
    text = await parseXlsx(data);
  } else if (extension === "txt") {
    format = "txt";
    text = new TextDecoder("utf-8").decode(data);
  } else if (extension === "hwp") {
    throw new Error("구형 HWP 바이너리는 직접 분석할 수 없습니다. HWPX 또는 PDF로 변환해 주세요.");
  } else {
    throw new Error("지원 형식은 PDF, HWPX, DOCX, XLSX, TXT입니다.");
  }

  const normalized = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim().slice(0, MAX_TEXT);
  if (!normalized) warnings.push("본문 텍스트를 추출하지 못했습니다. 스캔 PDF라면 OCR 연동이 필요합니다.");
  if (text.length > MAX_TEXT) warnings.push("본문이 길어 최초 100만 자만 분석했습니다.");
  return {
    format,
    pageCount,
    textLength: normalized.length,
    preview: normalized.slice(0, 1200),
    // Reserve room for late parking sections before the 80 generic article candidates.
    candidates: [...extractParkingPassages(normalized), ...extractRuleCandidates(normalized)].slice(0, 125)
      .map((c) => ({ ...c, page: pages.length ? pageOfQuote(pages, c.quote) : undefined })),
    warnings,
    ...(opts.keepText ? { text: normalized } : {}),
  };
}
