// Avoid overlapping memory-heavy computations within the credential DO.
// No pending queue retains credentials; excess work is declined immediately.
export function createExclusiveComputation() {
  let active = false;
  return async (operation) => {
    if (active) throw new Error("Password computation unavailable");
    active = true;
    try {
      return await operation();
    } finally {
      active = false;
    }
  };
}
