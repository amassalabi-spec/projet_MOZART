import {
  All, BadGatewayException, Controller, GatewayTimeoutException, Get, HttpException,
  NotFoundException, Req, Res, ServiceUnavailableException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import * as http from "node:http";
import * as https from "node:https";
import { pipeline } from "node:stream/promises";
import { routeFor } from "./routes";
import { origins, TokenVerifier } from "./token-verifier";

@Controller()
export class GatewayController {
  private readonly services = origins();
  private readonly serviceToken = process.env.GATEWAY_SERVICE_TOKEN;
  private readonly limit = Number(process.env.LIMITE_REQUETES_PAR_MINUTE ?? 600);
  private readonly counters = new Map<string, number>();
  private windowStart = Date.now();

  constructor(private readonly verifier: TokenVerifier) {
    if (!this.serviceToken || !Number.isSafeInteger(this.limit) || this.limit < 1) {
      throw new Error("Invalid gateway configuration");
    }
  }

  @Get("sante/vivant")
  live() { return { status: "ok" }; }

  @Get("sante/pret")
  async ready() {
    try {
      await Promise.all(Object.values(this.services).map(async origin => {
        const response = await fetch(new URL("/sante/pret", origin), {
          signal: AbortSignal.timeout(2500), redirect: "error",
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error();
      }));
    } catch { throw new ServiceUnavailableException(); }
    return { status: "ok" };
  }

  @All("{*path}")
  async forward(@Req() req: Request, @Res() res: Response) {
    const route = routeFor(req.method, req.path);
    if (!route) throw new NotFoundException();
    if (Date.now() - this.windowStart >= 60000) {
      this.windowStart = Date.now();
      this.counters.clear();
    }
    const client = req.socket.remoteAddress ?? "unknown";
    const count = (this.counters.get(client) ?? 0) + 1;
    this.counters.set(client, count);
    if (count > this.limit) {
      res.setHeader("Retry-After", Math.ceil((this.windowStart + 60000 - Date.now()) / 1000));
      throw new HttpException("Too many requests", 429);
    }

    // Liste fermée. Aucun cookie, jeton de service ou en-tête d'identité du client ne passe.
    const headers: http.OutgoingHttpHeaders = {
      "x-request-id": res.getHeader("x-request-id"),
      "x-service-token": this.serviceToken,
    };
    for (const name of ["accept", "content-type", "idempotency-key", "range", "if-range"]) {
      const value = req.header(name);
      if (value) headers[name] = value;
    }
    if (route.access === "private" || (route.access === "optional" && req.headers.authorization)) {
      const user = await this.verifier.verify(req.headers.authorization);
      headers["x-user-id"] = headers["x-utilisateur-id"] = user.id;
      headers["x-utilisateur-role"] = user.role;
    }
    const target = new URL(req.originalUrl, this.services[route.target]);
    const timeout = req.path.endsWith("/imports") ? 10000 : 3000;
    await relay(req, res, target, headers, timeout);
  }
}

export async function relay(req: Request, res: Response, url: URL, headers: http.OutgoingHttpHeaders, timeout: number) {
  const transport = url.protocol === "https:" ? https : http;
  const upstream = transport.request(url, { method: req.method, headers });
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    upstream.destroy(new Error("Timeout"));
  }, timeout);
  const close = () => { if (!res.writableEnded) upstream.destroy(); };
  res.once("close", close);
  try {
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      upstream.once("response", resolve);
      upstream.once("error", reject);
      if (req.method === "POST") req.pipe(upstream);
      else upstream.end();
    });
    const status = response.statusCode ?? 502;
    const type = response.headers["content-type"] ?? "";
    if (status >= 300 && (status < 400 || !type.startsWith("application/problem+json"))) {
      response.resume();
      throw new HttpException("Upstream error", status >= 400 && status < 600 ? status : 502);
    }
    res.status(status);
    for (const key of ["content-type", "content-length", "location", "content-range", "accept-ranges", "etag", "retry-after"]) {
      const value = response.headers[key];
      if (value !== undefined) res.setHeader(key, value);
    }
    if (req.path === "/api/v1/auth/connexion" && status === 200 && response.headers["set-cookie"]) {
      res.setHeader("Set-Cookie", response.headers["set-cookie"]);
    }
    await pipeline(response, res);
  } catch (error) {
    if (res.headersSent || res.destroyed) return;
    if (error instanceof HttpException) throw error;
    throw expired ? new GatewayTimeoutException() : new BadGatewayException();
  } finally {
    clearTimeout(timer);
    res.off("close", close);
    req.unpipe(upstream);
  }
}
