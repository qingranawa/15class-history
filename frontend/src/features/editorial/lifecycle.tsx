import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useBlocker, useLocation } from "react-router";
import { editorialEntryMode } from "@/app/legacy-routing";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { z } from "zod/mini";
import type { ZodMiniType } from "zod/mini";
import { ApiError, type ApiClient } from "@/api/client";
import { useSession } from "@/session/session-context";
import type { SessionIdentity } from "@/session/session-manager";
import { ErrorState } from "@/components/ui/states";
import { TablePageSkeleton } from "@/components/ui/page-skeletons";
import { roleAtLeast } from "@/session/committee-roles";
import { DirtyForms, type DirtySnapshot } from "./dirty-forms";

export { roleAtLeast };

type Write = (
  path: string,
  method: "POST" | "PUT" | "DELETE",
  payload: object | undefined,
  revision?: number,
  deferRefresh?: boolean,
) => Promise<void>;
type WriteResult = <T>(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  payload: object | undefined,
  revision: number | undefined,
  deferRefresh: boolean,
  schema: ZodMiniType<T>,
) => Promise<T>;
type ScopedWriteResult = <T>(
  scope: symbol,
  path: string,
  method: "POST" | "PUT" | "DELETE",
  payload: object | undefined,
  revision: number | undefined,
  deferRefresh: boolean,
  schema: ZodMiniType<T>,
) => Promise<T>;
type Editor = {
  identity: Readonly<SessionIdentity>;
  read: ApiClient["request"];
  write: Write;
  writeResult: WriteResult;
  epoch: number;
  markDirty(): void;
  markManualDirty(): void;
  clearManualDirty(): void;
  clearDirty(): void;
  beginFormSave(form?: HTMLFormElement): DirtySnapshot;
  hasNewerFormChanges(snapshot: DirtySnapshot): boolean;
  commitFormSave(snapshot: DirtySnapshot): boolean;
  confirmDiscard(keepDirty?: boolean): boolean;
  isFormDirty(form: HTMLFormElement): boolean;
  confirmFormDiscard(form: HTMLFormElement, keepDirty?: boolean): boolean;
  refreshQueries(): void;
  runPending<T>(action: () => Promise<T>): Promise<T>;
};
type SharedEditor = Omit<
  Editor,
  | "markDirty"
  | "markManualDirty"
  | "clearManualDirty"
  | "clearDirty"
  | "beginFormSave"
  | "hasNewerFormChanges"
  | "commitFormSave"
  | "write"
  | "writeResult"
  | "runPending"
> & {
  registry: DirtyForms;
  scopedWrite: ScopedWriteResult;
  scopedPending: <T>(scope: symbol, action: () => Promise<T>) => Promise<T>;
};
const EditorContext = createContext<SharedEditor | null>(null);
const response = z.object({});

export function EditorProvider({
  children,
  onNavigationDiscard,
}: {
  children: ReactNode;
  onNavigationDiscard?: () => void;
}) {
  const { snapshot, request } = useSession();
  const queryClient = useQueryClient();
  // In-flight and uncertain request identities are kept in memory only, scoped
  // to this panel and account. An explicitly repeated request uses the same key.
  const writes = useRef(new Map<string, { key: string; busy: boolean }>());
  // A multi-step operation can outlive its individual request (e.g. register
  // then verify a list). Do not let navigation discard the in-flight workflow.
  const operations = useRef(new Set<symbol>());
  const hasPending = useCallback(
    () =>
      operations.current.size > 0 ||
      [...writes.current.values()].some((item) => item.busy),
    [],
  );
  const abort = useRef(new AbortController());
  const dirty = useRef(new DirtyForms());
  const committedLocation = useLocation();
  // Browser unload protection does not cover SPA links or back/forward.
  // A filter change inside the active workbench is not an exit.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const changedPage = currentLocation.pathname !== nextLocation.pathname;
    const currentParams = new URLSearchParams(currentLocation.search);
    const nextParams = new URLSearchParams(nextLocation.search);
    const sameWorkbench =
      currentLocation.pathname === nextLocation.pathname &&
      (currentLocation.pathname === "/admin" ||
        currentLocation.pathname === "/editorial");
    const changedTab =
      sameWorkbench && currentParams.get("tab") !== nextParams.get("tab");
    const changedEditorialMode =
      editorialEntryMode(currentLocation.pathname, currentLocation.search) !==
      editorialEntryMode(nextLocation.pathname, nextLocation.search);
    return (
      (changedPage || changedTab || changedEditorialMode) &&
      (dirty.current.isDirty() || hasPending())
    );
  });
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    const writingAtBlock = hasPending();
    const onCommittedEntry = () =>
      (window.history.state?.key ?? "default") === committedLocation.key &&
      window.location.pathname === committedLocation.pathname &&
      window.location.search === committedLocation.search &&
      window.location.hash === committedLocation.hash;
    const resolveBlockedExit = () => {
      if (!onCommittedEntry()) return;
      window.removeEventListener("popstate", resolveBlockedExit);
      if (
        writingAtBlock ||
        hasPending() ||
        (dirty.current.isDirty() &&
          !window.confirm("当前编辑尚未保存，确定退出吗？"))
      ) {
        blocker.reset();
      } else {
        const discarded = dirty.current.isDirty();
        dirty.current.discardAll();
        if (discarded) onNavigationDiscard?.();
        blocker.proceed();
      }
    };
    // A blocked browser POP first moves the address bar to its destination.
    // React Router then restores the committed entry asynchronously. Resolve
    // the blocker only after that restoration, not inside the initial POP.
    window.addEventListener("popstate", resolveBlockedExit);
    resolveBlockedExit();
    return () => window.removeEventListener("popstate", resolveBlockedExit);
  }, [blocker, committedLocation, onNavigationDiscard, hasPending]);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current.isDirty() || hasPending()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const shouldBlockExit = () =>
      hasPending() ||
      (dirty.current.isDirty() &&
        !window.confirm("当前编辑尚未保存，确定退出吗？"));
    const beforeExit = (event: Event) => {
      if (shouldBlockExit()) event.preventDefault();
    };
    const registry = dirty.current;
    const capture = (event: Event) => registry.capture(event);
    const edit = (event: Event) => registry.capture(event, true);
    const reset = (event: Event) => {
      if (event.target instanceof HTMLFormElement) registry.reset(event.target);
    };
    const captureEvents = [
      "focusin",
      "pointerdown",
      "keydown",
      "click",
      "submit",
    ];
    const editEvents = [
      "input",
      "change",
      "form-select-change",
      "form-draft-change",
    ];
    captureEvents.forEach((type) =>
      document.addEventListener(type, capture, true),
    );
    editEvents.forEach((type) => document.addEventListener(type, edit, true));
    document.addEventListener("reset", reset, true);
    registry.observe(document);
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (
            node instanceof HTMLFormElement &&
            node.classList.contains("editorial-form")
          )
            registry.register(node);
          if (node instanceof Element) registry.observe(node);
        }
      registry.prune();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("archive-editor-before-sign-out", beforeExit);
    return () => {
      captureEvents.forEach((type) =>
        document.removeEventListener(type, capture, true),
      );
      editEvents.forEach((type) =>
        document.removeEventListener(type, edit, true),
      );
      document.removeEventListener("reset", reset, true);
      observer.disconnect();
      controller.abort();
      writes.current.clear();
      operations.current.clear();
      registry.clearAll();
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("archive-editor-before-sign-out", beforeExit);
    };
  }, [snapshot.epoch, hasPending]);
  const memo = useMemo<SharedEditor | null>(() => {
    const identity = snapshot.identity;
    if (!identity || !request || snapshot.status !== "authenticated")
      return null;
    const refreshQueries = () => {
      void queryClient.invalidateQueries({
        queryKey: ["editor", identity.id, snapshot.epoch],
      });
      void queryClient.invalidateQueries({
        queryKey: ["archive", identity.id, snapshot.epoch],
      });
    };
    const recordManagement = (path: string) =>
      roleAtLeast(identity.role, "SupervisorGeneral") &&
      /^\/api\/(?:records(?:\/|\?|$)|record-versions\/|relations\/)/.test(path);
    const read: ApiClient["request"] = (path, schema, init) => {
      const headers = new Headers(init?.headers);
      if (recordManagement(path)) headers.set("X-Record-Management", "true");
      return request(path, schema, { ...init, headers });
    };
    const scopedWrite: SharedEditor["scopedWrite"] = async (
      scope,
      path,
      method,
      payload,
      revision,
      deferRefresh,
      schema,
    ) => {
      const pendingOperation = Symbol();
      operations.current.add(pendingOperation);
      try {
        const draft = dirty.current.begin(scope);
        const signal = abort.current.signal;
        if (signal.aborted) throw new Error("工作区会话已结束");
        if (
          revision !== undefined &&
          (!Number.isSafeInteger(revision) || revision < 0)
        ) {
          throw new Error("缺少有效修订号，刷新后再保存。");
        }
        const body =
          payload === undefined ? undefined : JSON.stringify(payload);
        const bytes = new TextEncoder().encode(
          JSON.stringify([path, method, revision, body]),
        );
        const digest = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ).join(".");
        if (signal.aborted) throw new Error("工作区会话已结束");
        const state = writes.current.get(digest) ?? {
          key: crypto.randomUUID(),
          busy: false,
        };
        if (state.busy) throw new Error("此操作正在提交");
        writes.current.set(digest, state);
        state.busy = true;
        const headers = new Headers({ "Idempotency-Key": state.key });
        if (recordManagement(path)) headers.set("X-Record-Management", "true");
        if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
        else if (method === "POST" && path === "/api/records")
          headers.set("If-Match", '"0"');
        try {
          const result = await request(path, schema, {
            method,
            headers,
            signal,
            ...(body === undefined ? {} : { body }),
          });
          writes.current.delete(digest);
          dirty.current.success(draft);
          if (!deferRefresh && !dirty.current.hasNewer(draft))
            void queryClient.invalidateQueries({
              queryKey: ["editor", identity.id, snapshot.epoch],
            });
          if (path === "/api/materials" || path.startsWith("/api/materials/")) {
            void queryClient.invalidateQueries({
              queryKey: ["account", "submissions", identity.id, snapshot.epoch],
            });
          } else {
            if (!deferRefresh && !dirty.current.hasNewer(draft))
              void queryClient.invalidateQueries({
                queryKey: ["archive", identity.id, snapshot.epoch],
              });
          }
          return result;
        } catch (error) {
          // A known revision conflict can only be resolved by loading the record
          // and checking changes. An uncertain outcome must keep its operation ID.
          if (
            error instanceof ApiError &&
            error.status < 500 &&
            !(
              error.status === 401 &&
              error.code === "REAUTH_REQUIRED" &&
              ((error.reauthPurpose === "publication" &&
                method === "POST" &&
                /^\/api\/records\/\d+\/publish$/.test(path)) ||
                (error.reauthPurpose === "permission_change" &&
                  method === "PUT" &&
                  /^\/api\/users\/\d+\/role$/.test(path) &&
                  payload &&
                  "role" in payload &&
                  payload.role === "user") ||
                (error.reauthPurpose === "data_delete" &&
                  method === "DELETE" &&
                  /^\/api\/records\/\d+$/.test(path) &&
                  payload &&
                  "governance_request_id" in payload &&
                  typeof payload.governance_request_id === "string"))
            ) &&
            (error.status !== 409 || error.currentRevision !== undefined)
          )
            writes.current.delete(digest);
          throw error;
        } finally {
          state.busy = false;
        }
      } finally {
        operations.current.delete(pendingOperation);
      }
    };
    return {
      identity,
      epoch: snapshot.epoch,
      read,
      scopedWrite,
      registry: dirty.current,
      refreshQueries,
      scopedPending: async (scope, action) => {
        dirty.current.begin(scope);
        const operation = Symbol();
        operations.current.add(operation);
        try {
          return await action();
        } finally {
          operations.current.delete(operation);
        }
      },
      isFormDirty: (form) => dirty.current.isDirty(form),
      confirmFormDiscard: (form, keepDirty = false) => {
        if (hasPending()) return false;
        if (
          dirty.current.isDirty(form) &&
          !window.confirm("当前编辑尚未保存，确定放弃吗？")
        )
          return false;
        if (!keepDirty) dirty.current.discardForm(form);
        return true;
      },
      confirmDiscard: (keepDirty = false) => {
        if (hasPending()) return false;
        if (
          dirty.current.currentIsDirty() &&
          !window.confirm("当前编辑尚未保存，确定放弃吗？")
        )
          return false;
        if (!keepDirty && !dirty.current.discardCurrent())
          dirty.current.discardAll();
        return true;
      },
    };
  }, [queryClient, request, snapshot, hasPending]);
  return memo ? (
    <EditorContext.Provider value={memo}>
      <div>{children}</div>
    </EditorContext.Provider>
  ) : null;
}

export function useEditor() {
  const editor = useContext(EditorContext);
  const scope = useRef(Symbol());
  useEffect(
    () => () => editor?.registry.release(scope.current),
    [editor?.registry],
  );
  return useMemo(() => {
    if (!editor) throw new Error("编纂工作区会话不可用");
    const key = scope.current;
    return {
      ...editor,
      write: async (
        path: string,
        method: "POST" | "PUT" | "DELETE",
        payload: object | undefined,
        revision?: number,
        deferRefresh = false,
      ) => {
        await editor.scopedWrite(
          key,
          path,
          method,
          payload,
          revision,
          deferRefresh,
          response,
        );
      },
      writeResult: <T,>(
        path: string,
        method: "POST" | "PUT" | "DELETE",
        payload: object | undefined,
        revision: number | undefined,
        deferRefresh: boolean,
        schema: ZodMiniType<T>,
      ) =>
        editor.scopedWrite(
          key,
          path,
          method,
          payload,
          revision,
          deferRefresh,
          schema,
        ),
      runPending: <T,>(action: () => Promise<T>) =>
        editor.scopedPending(key, action),
      markDirty: () => editor.registry.mark(key),
      markManualDirty: () => editor.registry.markManual(key),
      clearManualDirty: () => editor.registry.clearManual(key),
      clearDirty: () => editor.registry.clear(key),
      beginFormSave: (form?: HTMLFormElement) =>
        editor.registry.begin(key, form),
      hasNewerFormChanges: (snapshot: DirtySnapshot) =>
        editor.registry.hasNewer(snapshot),
      commitFormSave: (snapshot: DirtySnapshot) =>
        editor.registry.commit(snapshot),
    };
  }, [editor]);
}

export function useEditorQuery<T>(
  key: readonly unknown[],
  path: string,
  schema: ZodMiniType<T>,
  enabled = true,
  staleTime = 30_000,
) {
  const { identity, epoch, read } = useEditor();
  return useQuery({
    queryKey: ["editor", identity.id, epoch, ...key, path],
    queryFn: ({ signal }) => read(path, schema, { signal }),
    networkMode: "always",
    staleTime,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    enabled,
  });
}

export function queryData<T>(query: UseQueryResult<T>) {
  const denied =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status);
  return denied ? undefined : query.data;
}

export function EditorQueryState<T>({
  query,
  label,
}: {
  query: UseQueryResult<T>;
  label: string;
}) {
  return query.isError ? (
    <ErrorState
      title={`${label}加载失败`}
      onRetry={() => {
        void query.refetch();
      }}
    />
  ) : (
    <TablePageSkeleton rows={3} />
  );
}

export class EditorialInputError extends Error {}

export function writeError(error: unknown) {
  if (error instanceof EditorialInputError) return error.message;
  if (error instanceof ApiError) {
    if (error.status === 409 && error.currentRevision !== undefined) {
      return `内容已有新修订（${error.currentRevision}）。请重新读取并核对，未自动重试。`;
    }
    if (error.status === 409)
      return "操作有冲突或结果待确认。请重新读取并核对，未自动重试。";
    if (error.status === 401 || error.status === 403)
      return "当前会话无权执行此操作。";
    if (error.status === 404) return "内容已不存在或不可访问。";
    if (error.status === 428) return "修订号缺失。请重新读取并核对。";
    if (error.status === 400) return error.message || "请检查填写内容。";
  }
  return "无法确认操作结果。请先重新读取确认数据，再决定是否重新提交。";
}

export const integerId = z.int().check(z.positive());
export const accessLevel = z.int().check(z.minimum(0), z.maximum(6));
export const revision = z.int().check(z.nonnegative());
export const shortText = z.nullish(z.string());
export const sourceChoices = z.array(
  z.object({
    id: integerId,
    title: z.string(),
    access_level: accessLevel,
    status: z.string(),
  }),
);
export const personChoices = z.array(
  z.object({ id: integerId, name: z.string() }),
);
