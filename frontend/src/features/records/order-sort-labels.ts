import type { RecordSort } from "./model";

export const orderSortLabels: Readonly<Record<RecordSort, string>> = {
  date: "时间顺序",
  characters: "涉及人物最多",
  length: "字数最多",
};
