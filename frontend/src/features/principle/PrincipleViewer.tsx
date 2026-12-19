import { PDFViewer, type Viewer } from "@embedpdf/viewer-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/states";
import { useTheme } from "@/app/theme-provider";

export default function PrincipleViewer({
  bytes,
  onError,
}: {
  bytes: ArrayBuffer;
  onError: () => void;
}) {
  const theme = useTheme();
  const [opened, setOpened] = useState(false);
  const unsubscribe = useRef<(() => void)[]>([]);
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const onReady = useCallback((viewer: Viewer) => {
    unsubscribe.current.forEach((stop) => stop());
    unsubscribe.current = [
      viewer.documents.onOpened(() => setOpened(true)),
      viewer.documents.onOpenFailed(() => errorRef.current()),
      viewer.documents.onLocked(() => errorRef.current()),
    ];
    if (viewer.documents.getActive()?.status === "ready") setOpened(true);
  }, []);

  useEffect(() => {
    return () => unsubscribe.current.forEach((stop) => stop());
  }, []);

  useEffect(() => {
    if (opened) return;
    const timeout = window.setTimeout(() => errorRef.current(), 45_000);
    return () => window.clearTimeout(timeout);
  }, [opened]);

  return (
    <div
      className="principle-viewer"
      data-document-state={opened ? "ready" : "loading"}
    >
      <PDFViewer
        className="principle-viewer__surface"
        src={bytes}
        locale="zh-CN"
        theme={theme}
        readOnly
        features={{
          annotations: false,
          shapes: false,
          stamps: false,
          comments: false,
          forms: false,
          signatures: false,
          pages: false,
          "documents.open": false,
        }}
        onReady={onReady}
        style={{ width: "100%", height: "100%" }}
      />
      {!opened && (
        <div className="principle-viewer__loading">
          <LoadingState label="正在初始化宪章阅读器" />
        </div>
      )}
    </div>
  );
}
