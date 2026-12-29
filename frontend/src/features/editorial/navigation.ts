import {
  BarChart3,
  BookUser,
  CalendarDays,
  CalendarHeart,
  ClipboardCheck,
  ContactRound,
  FilePenLine,
  FolderOpen,
  Landmark,
  LibraryBig,
  Settings,
  ShieldCheck,
  Users,
  UserCog,
  Megaphone,
  FileText,
  type LucideIcon,
} from "lucide-react";

type NavigationId =
  | "dashboard"
  | "records"
  | "materials"
  | "drafts"
  | "review"
  | "comments"
  | "published"
  | "characters"
  | "committee"
  | "biography"
  | "timeline"
  | "topics"
  | "commemorations"
  | "roster"
  | "users"
  | "access"
  | "recruitment"
  | "tickets"
  | "reports"
  | "announcements"
  | "documents"
  | "system";
type NavigationItem = {
  id: NavigationId;
  label: string;
  icon: LucideIcon;
  role: string;
};

export const adminNavigation: { label: string; items: NavigationItem[] }[] = [
  {
    label: "概览",
    items: [
      {
        id: "dashboard",
        label: "工作台",
        icon: BarChart3,
        role: "MaterialCollector",
      },
    ],
  },
  {
    label: "史事管理",
    items: [
      {
        id: "records",
        label: "全部史事",
        icon: FilePenLine,
        role: "SupervisorGeneral",
      },
      {
        id: "materials",
        label: "素材",
        icon: FolderOpen,
        role: "MaterialCollector",
      },
      { id: "drafts", label: "草稿", icon: FilePenLine, role: "DraftWriter" },
      { id: "review", label: "待审核", icon: ClipboardCheck, role: "Reviewer" },
      {
        id: "comments",
        label: "评论审议",
        icon: ClipboardCheck,
        role: "Reviewer",
      },
      {
        id: "characters",
        label: "相关人物",
        icon: Users,
        role: "SupervisorGeneral",
      },
    ],
  },
  {
    label: "编纂管理",
    items: [
      {
        id: "committee",
        label: "委员会史",
        icon: Landmark,
        role: "DraftWriter",
      },
      {
        id: "biography",
        label: "列传管理",
        icon: BookUser,
        role: "DraftWriter",
      },
      {
        id: "timeline",
        label: "大事年表",
        icon: CalendarDays,
        role: "DraftWriter",
      },
      { id: "topics", label: "专题史", icon: LibraryBig, role: "DraftWriter" },
      {
        id: "commemorations",
        label: "纪念日",
        icon: CalendarHeart,
        role: "DraftWriter",
      },
    ],
  },
  {
    label: "公告与文件",
    items: [
      {
        id: "announcements",
        label: "公告管理",
        icon: Megaphone,
        role: "directors",
      },
      {
        id: "documents",
        label: "委员会文件",
        icon: FileText,
        role: "directors",
      },
    ],
  },
  {
    label: "组织与权限",
    items: [
      {
        id: "roster",
        label: "班级名册",
        icon: ContactRound,
        role: "SupervisorGeneral",
      },
      {
        id: "users",
        label: "职员管理",
        icon: UserCog,
        role: "SupervisorGeneral",
      },
      {
        id: "access",
        label: "访问等级",
        icon: ShieldCheck,
        role: "SupervisorGeneral",
      },
      {
        id: "recruitment",
        label: "招募管理",
        icon: ContactRound,
        role: "directors",
      },
      {
        id: "tickets",
        label: "工单管理",
        icon: ShieldCheck,
        role: "SupervisorGeneral",
      },
      {
        id: "reports",
        label: "监督举报",
        icon: ShieldCheck,
        role: "SupervisorGeneral",
      },
      { id: "system", label: "系统设置", icon: Settings, role: "directors" },
    ],
  },
];

const editorialExtras: NavigationItem[] = [
  { id: "published", label: "已发布史事", icon: LibraryBig, role: "Reviewer" },
];

export const editorialNavigation = [
  "materials",
  "drafts",
  "review",
  "published",
  "committee",
  "biography",
  "timeline",
  "topics",
  "commemorations",
].map((id) =>
  [...adminNavigation.flatMap((group) => group.items), ...editorialExtras].find(
    (item) => item.id === id,
  )!,
);
