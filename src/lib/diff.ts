export type DiffOp = { type: "equal" | "add" | "del"; text: string; oldNo?: number; newNo?: number };

/** Line diff via longest-common-subsequence. Inputs are small source files. */
export function diffLines(before: string, after: string): DiffOp[] {
  const a = before.replace(/\n$/, "").split("\n");
  const b = after.replace(/\n$/, "").split("\n");
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "equal", text: a[i], oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", text: a[i], oldNo: i + 1 });
      i++;
    } else {
      ops.push({ type: "add", text: b[j], newNo: j + 1 });
      j++;
    }
  }
  while (i < n) ops.push({ type: "del", text: a[i], oldNo: ++i });
  while (j < m) ops.push({ type: "add", text: b[j], newNo: ++j });
  return ops;
}

export interface SideBySideRow {
  left: { no: number; text: string; type: "equal" | "del" | "empty" };
  right: { no: number; text: string; type: "equal" | "add" | "empty" };
}

/** Pair deletions with additions so modified lines sit on the same row. */
export function toSideBySide(ops: DiffOp[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.type === "equal") {
      rows.push({ left: { no: op.oldNo!, text: op.text, type: "equal" }, right: { no: op.newNo!, text: op.text, type: "equal" } });
      k++;
      continue;
    }
    const dels: DiffOp[] = [];
    const adds: DiffOp[] = [];
    while (k < ops.length && ops[k].type !== "equal") {
      (ops[k].type === "del" ? dels : adds).push(ops[k]);
      k++;
    }
    const len = Math.max(dels.length, adds.length);
    for (let x = 0; x < len; x++) {
      const d = dels[x];
      const a = adds[x];
      rows.push({
        left: d ? { no: d.oldNo!, text: d.text, type: "del" } : { no: 0, text: "", type: "empty" },
        right: a ? { no: a.newNo!, text: a.text, type: "add" } : { no: 0, text: "", type: "empty" },
      });
    }
  }
  return rows;
}

export function diffStats(before: string, after: string) {
  const ops = diffLines(before, after);
  return { additions: ops.filter((o) => o.type === "add").length, deletions: ops.filter((o) => o.type === "del").length };
}

export function unifiedPatch(path: string, before: string, after: string) {
  const ops = diffLines(before, after);
  const lines = [`--- a/${path}`, `+++ b/${path}`];
  for (const o of ops) lines.push(`${o.type === "add" ? "+" : o.type === "del" ? "-" : " "}${o.text}`);
  return lines.join("\n");
}
