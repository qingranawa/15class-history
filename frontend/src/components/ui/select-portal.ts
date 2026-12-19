import { createContext } from "react";

// 原生模态对话框以外的节点处于 inert 状态，弹层需挂在对话框内。
export const SelectPortalContext = createContext<HTMLElement | null>(null);
