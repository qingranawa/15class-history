// Reset an already-loaded cache without loading React Query in the anonymous shell.
let reset: (() => void) | undefined;
export function registerAppQueryReset(handler: () => void): void { reset = handler; }
export function resetLoadedAppQueries(): void { reset?.(); }
