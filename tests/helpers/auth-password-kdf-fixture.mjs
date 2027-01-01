import {
  createPasswordCredential,
  verifyPasswordCredential,
} from "../../worker/src/kdf-service/password.js";

// Only the isolated test transport is substituted; the native KDF is real.
export function passwordKdfFixture() {
  return {
    getByName() {
      return {
        createCredential: createPasswordCredential,
        verifyCredential: verifyPasswordCredential,
      };
    },
  };
}
