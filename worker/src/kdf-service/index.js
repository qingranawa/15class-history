import { DurableObject } from "cloudflare:workers";
import { createExclusiveComputation } from "./capacity.js";
import {
  createPasswordCredential,
  verifyPasswordCredential,
} from "./password.js";

// Only the approved internal Durable Object binding can reach these RPC methods.
// No credential or derived value is stored in this object or included in logs.
export class PasswordKdf extends DurableObject {
  #compute = createExclusiveComputation();

  async createCredential(password) {
    return this.#compute(() => createPasswordCredential(password));
  }

  async verifyCredential(password, stored) {
    return this.#compute(() => verifyPasswordCredential(password, stored));
  }
}

// No HTTP business endpoint, even if a deployment is misconfigured.
export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
};
