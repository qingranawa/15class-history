import { useEffect, useState } from "react";
import { createApiClient } from "@/api/client";
import { capabilitiesSchema, type Capabilities } from "./auth-ui-contract";
const guest = createApiClient();
export function useAuthCapabilities() {
  const [value, setValue] = useState<Capabilities | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void guest
      .request("/api/auth/capabilities", capabilitiesSchema, {
        signal: controller.signal,
      })
      .then(setValue, () => undefined);
    return () => controller.abort();
  }, []);
  return value;
}
