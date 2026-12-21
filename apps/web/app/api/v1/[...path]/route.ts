import { handle } from "../../../../lib/bff";

export const runtime = "nodejs";

function route(request: Request) {
  return handle(request, {
    gateway: process.env.GATEWAY_URL,
    origin: process.env.WEB_ORIGIN,
  });
}

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE, route as HEAD };
