import { describe, expect, it } from "vitest";
import { mergeWorklog, planProjects, worklogFromCsv, parseCsv, mergeById } from "../lib/project/sync";
import { worklogCsv, type WorkEntry } from "../lib/worklog";

const P = (id: string, updatedAt: string) => ({ id, updatedAt }) as never;

describe("서버 동기화 계획", () => {
  it("새 컴퓨터(빈 브라우저)는 서버 것을 모두 받는다", () => {
    const r = planProjects([], {}, { a: "2026-12-01", b: "2026-12-02" }, {});
    expect(r.pull.sort()).toEqual(["a", "b"]);
    expect(r.push).toEqual([]);
  });
  it("늦게 고친 쪽이 이긴다", () => {
    const r = planProjects([P("a", "2026-12-05"), P("b", "2026-12-01"), P("c", "2026-12-03")], {}, { a: "2026-12-04", b: "2026-12-02" }, {});
    expect(r.push.sort()).toEqual(["a", "c"]);
    expect(r.pull).toEqual(["b"]);
  });
  it("다른 컴퓨터에서 지운 프로젝트는 여기서도 지우고, 여기서 지운 것은 서버에서 지운다", () => {
    const r = planProjects([P("a", "2026-12-01")], { b: "2026-12-10" }, { b: "2026-12-02" }, { a: "2026-12-05" });
    expect(r.drop).toEqual(["a"]);
    expect(r.deleteOnServer).toEqual({ b: "2026-12-10" });
    expect(r.pull).toEqual([]);
  });
  it("지운 뒤 다른 곳에서 더 늦게 고쳤으면 살린다", () => {
    const r = planProjects([], { b: "2026-12-01" }, { b: "2026-12-02" }, {});
    expect(r.pull).toEqual(["b"]);
    expect(r.deleteOnServer).toEqual({});
  });
});

describe("업무일지", () => {
  const e = (id: string, updatedAt: string, content = id): WorkEntry => ({ id, date: "2026-12-20", projectName: "x", stage: "법규검토", status: "progress", content, createdAt: updatedAt, updatedAt });
  it("항목별로 합치고 삭제를 반영한다", () => {
    const m = mergeWorklog({ entries: [e("1", "2026-12-02", "로컬"), e("3", "2026-12-01")], deleted: { "2": "2026-12-05" }, updatedAt: "2026-12-05" },
      { entries: [e("1", "2026-12-01", "서버"), e("2", "2026-12-01")], deleted: {}, updatedAt: "2026-12-01" });
    expect(m.entries.map((x) => x.id).sort()).toEqual(["1", "3"]);
    expect(m.entries.find((x) => x.id === "1")!.content).toBe("로컬");
  });
  it("내보낸 CSV를 다시 가져올 수 있다", () => {
    const list = [{ ...e("1", "2026-12-20", "합필 규모검토, \"도생안\" 284세대"), stage: "규모검토" as const, status: "done" as const, next: "시 협의" }];
    const back = worklogFromCsv(worklogCsv(list), [{ id: "p1", name: "x" }]);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ date: "2026-12-20", projectName: "x", projectId: "p1", stage: "규모검토", status: "done", content: "합필 규모검토, \"도생안\" 284세대", next: "시 협의" });
  });
  it("엑셀·시트에서 받은 CSV(날짜 형식이 달라도)를 읽는다", () => {
    const rows = parseCsv("날짜,프로젝트,단계,상태,진행사항\r\n2026. 12. 7.,고등동 336-2,규모검토,진행 중,\"줄1\n줄2\"\r\n");
    expect(rows).toHaveLength(2);
    const back = worklogFromCsv("날짜,프로젝트,단계,상태,진행사항\n2026. 12. 7.,고등동 336-2,규모검토,진행 중,메모\n", []);
    expect(back[0]).toMatchObject({ date: "2026-12-07", stage: "규모검토", status: "progress" });
  });
  it("백업 합치기는 id별 최신", () => {
    expect(mergeById([P("a", "1"), P("b", "2")] as never[], [P("a", "3")] as never[]).map((x: { updatedAt: string }) => x.updatedAt).sort()).toEqual(["2", "3"]);
  });
});
