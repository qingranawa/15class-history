import { StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppProviders } from "../../src/app/providers";
import {
  ToastProvider,
  useToast,
} from "../../src/components/shared/ToastProvider";
import { Button } from "../../src/components/ui/button";
import { Dialog } from "../../src/components/ui/dialog";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../src/components/ui/states";

function FoundationHarness() {
  const { showToast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  return (
    <main aria-label="公共组件合成测试">
      <Button onClick={() => setDialogOpen(true)} type="button">
        打开对话框
      </Button>
      <Button
        onClick={() =>
          showToast({
            title: "合成成功通知",
            description: "由合成测试触发",
            variant: "success",
            durationMs: 0,
          })
        }
        type="button"
      >
        显示成功通知
      </Button>
      <Button
        onClick={() =>
          showToast({
            title: "合成错误通知",
            variant: "error",
            durationMs: 0,
          })
        }
        type="button"
      >
        显示错误通知
      </Button>
      <LoadingState label="合成加载状态" />
      <EmptyState title="合成空状态" description="没有真实业务数据。" />
      <ErrorState
        title="合成错误状态"
        description="此状态仅覆盖通用错误 UI。"
        onRetry={() => setRetryCount((count) => count + 1)}
      />
      <output data-testid="retry-count">{retryCount}</output>
      <Dialog
        open={dialogOpen}
        title="合成对话框"
        description="测试键盘关闭与焦点恢复。"
        onOpenChange={setDialogOpen}
      >
        <p>合成对话框内容</p>
      </Dialog>
    </main>
  );
}

export function mountFoundationHarness(container: HTMLElement): () => void {
  const root: Root = createRoot(container);
  root.render(
    <StrictMode>
      <AppProviders>
        <ToastProvider>
          <FoundationHarness />
        </ToastProvider>
      </AppProviders>
    </StrictMode>,
  );
  return () => root.unmount();
}
