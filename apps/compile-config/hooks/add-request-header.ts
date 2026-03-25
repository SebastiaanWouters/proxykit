import { defineRequestHook, replaceRequest } from "proxykit";
import { getHookValue } from "../lib/hook-value";

export default defineRequestHook({
  name: "add-request-header",
  transform: ({ request }) => replaceRequest(request, {
    headers: {
      ...Object.fromEntries(request.headers.entries()),
      "x-hook-value": getHookValue(),
    },
  }),
});
