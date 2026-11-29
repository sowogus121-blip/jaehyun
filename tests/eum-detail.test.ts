import { describe, it, expect } from "vitest";
import { parseGosiDetail } from "../lib/review/eum-shared";

describe("토지이음 고시 상세 첨부", () => {
  it("대용량 첨부(DownloadBig.jsp)도 첨부 목록에 넣는다", () => {
    const html = `<a href="javascript:download('/web/FileDownload.do', '/20261123/webcommon/mapboard/WcBdMapForm.jsp/결정(변경)도.png')">결정(변경)도.png (871 KByte)</a>
<a href="/web/ac/DownloadBig.jsp?isGosi=Y&amp;filename=%BC%AD.pdf&amp;filepath=%2F20261123" target="_blank">서울특별시_제2026-393호_고시.pdf (16,154 KByte)</a>`;
    const d = parseGosiDetail(html, "645457");
    expect(d.attachments).toHaveLength(2);
    expect(d.attachments[1]).toMatchObject({ name: "서울특별시_제2026-393호_고시.pdf", ext: "pdf", path: "/web/ac/DownloadBig.jsp?isGosi=Y&filename=%BC%AD.pdf&filepath=%2F20261123" });
  });
});
