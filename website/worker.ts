/** Answers what is not a file: the requests to sign in to the demo. */
import { createServer } from "../examples/react-app/server.ts";

interface Env {
  readonly DOMAIN: string;
  readonly SESSION_SECRET: string;
}

const worker: { fetch(request: Request, env: Env): Promise<Response> } = {
  fetch: (request, env) =>
    createServer({ domain: env.DOMAIN, secret: env.SESSION_SECRET })(request),
};

export default worker;
