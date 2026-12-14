import { lazy, type ComponentType } from "react";

export function lazyQuerySurface<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  return lazy(async () => {
    const [Surface, { AppQueryProvider }] = await Promise.all([load(), import("@/api/query-provider")]);
    return { default: (props: Props) => <AppQueryProvider><Surface {...props} /></AppQueryProvider> };
  });
}
