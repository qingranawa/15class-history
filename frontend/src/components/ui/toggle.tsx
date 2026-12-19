import * as TogglePrimitive from "@radix-ui/react-toggle";
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import clsx from "clsx";
import type { ComponentProps } from "react";
import "@/styles/toggle.css";

export function Toggle({ className, ...props }: ComponentProps<typeof TogglePrimitive.Root>) {
  return <TogglePrimitive.Root className={clsx("ui-toggle", className)} {...props} />;
}

export function ToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return <ToggleGroupPrimitive.Root className={clsx("ui-toggle-group", className)} {...props} />;
}

export const ToggleGroupItem = ToggleGroupPrimitive.Item;
