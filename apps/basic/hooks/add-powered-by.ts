import { defineResponseHook, replaceResponse } from "proxykit";

export default defineResponseHook({
  name: "add-powered-by",
  transform: ({ response }) => replaceResponse(response, {
    headers: new Headers([...response.headers.entries(), ["x-powered-by", "proxykit"]]),
  }),
});
