export type LegacySearch = Record<string, unknown> & {
  view?: unknown;
  grade?: unknown;
  sort?: unknown;
  order?: unknown;
  recordSort?: unknown;
  recordOrder?: unknown;
  layout?: unknown;
  reading?: unknown;
  readingId?: unknown;
  readingRecord?: unknown;
  readingPerson?: unknown;
  embedded?: unknown;
  own?: unknown;
  tab?: unknown;
  redirect?: unknown;
};

export const LEGACY_VIEWS = [
  { value: "zhengshi", label: "正史" },
  { value: "grade", label: "学期" },
  { value: "latest", label: "最新" },
  { value: "waishi", label: "外史" },
  { value: "xishi", label: "戏史" },
  { value: "characters", label: "人物" },
  { value: "biographies", label: "列传" },
  { value: "committee", label: "委员会史" },
  { value: "timeline", label: "年表" },
  { value: "topics", label: "专题" },
  { value: "stats", label: "统计" },
] as const;

export type LegacyView = (typeof LEGACY_VIEWS)[number]["value"];

export const LEGACY_GRADES = [
  "七上",
  "七下",
  "八上",
  "八下",
  "九上",
  "九下",
] as const;
export type LegacyGrade = (typeof LEGACY_GRADES)[number];

export const LEGACY_PAGES = {
  "login.html": {
    title: "登录与注册",
    section: "账户",
  },
  "account.html": {
    title: "账户",
    section: "账户",
  },
  "submit.html": {
    title: "提交草稿",
    section: "投稿与编纂",
  },
  "admin.html": {
    title: "管理工作台",
    section: "管理",
  },
  "editorial.html": {
    title: "编纂工作台",
    section: "编纂",
  },
  "contribute.html": {
    title: "投稿说明",
    section: "信息页面",
  },
  "joinus.html": {
    title: "加入我们",
    section: "信息页面",
  },
  "guide.html": {
    title: "使用指南",
    section: "信息页面",
  },
  "disclaimer.html": {
    title: "免责声明",
    section: "信息页面",
  },
} as const;

export type LegacyPagePath = keyof typeof LEGACY_PAGES;

export function getLegacyPage(path: string) {
  return Object.prototype.hasOwnProperty.call(LEGACY_PAGES, path)
    ? LEGACY_PAGES[path as LegacyPagePath]
    : undefined;
}

export function getLegacyView(value: unknown) {
  if (typeof value !== "string") return LEGACY_VIEWS[0];
  return LEGACY_VIEWS.find((view) => view.value === value) ?? LEGACY_VIEWS[0];
}

export function isKnownLegacyView(value: unknown): value is LegacyView {
  return (
    typeof value === "string" &&
    LEGACY_VIEWS.some((view) => view.value === value)
  );
}

// Both the router and credentials use the exact two legacy path families.
// Do not admit encoded variants, trailing separators or arbitrary nesting.
export function isLegacyPagePath(pathname: string, page: LegacyPagePath): boolean {
  return pathname === "/" + page || pathname === "/history/" + page;
}

function singleEnabledFlag(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 && values[0] === "1";
}

// Use the same raw URL classification for admission, session credential
// selection and presentation. Router JSON search can turn "%221%22" into
// the string "1"; a quoted or duplicated mode is not a valid legacy URL.
export function editorialEntryMode(pathname: string, rawSearch: string) {
  if (!isLegacyPagePath(pathname, "editorial.html")) return null;
  const params = new URLSearchParams(rawSearch);
  if (params.has("embedded")) return singleEnabledFlag(params, "embedded") ? "embedded" : null;
  return singleEnabledFlag(params, "own") ? "own" : null;
}


export function updateLegacyViewSearch(
  previous: LegacySearch,
  view: LegacyView,
): LegacySearch {
  const next: LegacySearch = { ...previous, view };

  if (previous.view !== view) {
    delete next.reading;
    delete next.readingId;
    delete next.readingRecord;
    delete next.readingPerson;
  }

  if (view !== "grade") delete next.grade;
  if (view === "characters") {
    next.sort ??= "popularity";
    next.order ??= "desc";
  } else {
    delete next.sort;
    delete next.order;
  }
  if (["grade", "zhengshi", "waishi", "xishi"].includes(view)) {
    next.recordSort ??= "date";
    next.recordOrder ??= "asc";
  } else {
    delete next.recordSort;
    delete next.recordOrder;
  }
  if (next.layout !== "grid") delete next.layout;

  return next;
}
