import { handlePublicMcp } from "../../../../_lib/routes/mcp-public-oauth.js";
export const onRequest = ({ request, env }) =>
  handlePublicMcp(request, env, new URL(request.url).pathname);
