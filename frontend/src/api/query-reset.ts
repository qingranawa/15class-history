// Keep credential/scope invalidation synchronous without loading React Query
// before a feature needs it. Before registration no app cache exists.
let reset: (() => void) | undefined;

export function registerAppQueryReset(handler: () => void): void {
  reset = handler;
}

export function resetLoadedAppQueries(): void {
  reset?.();
}
