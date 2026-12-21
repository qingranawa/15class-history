import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog } from "@/components/ui/dialog";
import {
  FieldSelect,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

function Choices({ label }: { label: string }) {
  return (
    <>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="first">第一项</SelectItem>
        <SelectItem value="second">第二项</SelectItem>
      </SelectContent>
    </>
  );
}

function Harness() {
  const [controlledOpen, setControlledOpen] = useState(false);
  const [controlledValue, setControlledValue] = useState("first");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogValue, setDialogValue] = useState("first");

  return (
    <main>
      <h1>合成选择器交互测试</h1>
      <Select
        open={controlledOpen}
        onOpenChange={setControlledOpen}
        value={controlledValue}
        onValueChange={setControlledValue}
      >
        <Choices label="受控选择器" />
      </Select>
      <Select defaultValue="first">
        <Choices label="非受控选择器" />
      </Select>
      <button className="test-control" type="button" onClick={() => setDialogOpen(true)}>
        打开弹窗选择器
      </button>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} title="合成弹窗表单">
        <FieldSelect
          label="弹窗 Portal 选择器"
          value={dialogValue}
          onChange={setDialogValue}
          options={[["first", "第一项"], ["second", "第二项"]]}
        />
      </Dialog>
    </main>
  );
}

document.addEventListener("pointerdown", (event) => {
  document.documentElement.dataset.lastPointerType = (event as PointerEvent).pointerType;
}, true);

createRoot(document.getElementById("root")!).render(<Harness />);
