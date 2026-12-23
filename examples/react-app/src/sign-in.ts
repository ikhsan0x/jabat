import type { SignInConfig } from "@jabat/react";

/** Talks to the server in `server.ts`, which decides who is signed in. */
export const signIn: SignInConfig = {
  statement: "Sign in to the Jabat demo.",
  // Everything here works without it. Leave this out if your app is of no use otherwise.
  isRequired: false,
  getNonce: async () => (await ask("nonce")).nonce ?? "",
  verify: async (proof) => (await post("sign-in", proof)).ok,
  getSession: async () => (await ask("session")).address ?? null,
  signOut: () => post("sign-out", {}),
};

async function ask(path: string): Promise<{ nonce?: string; address?: string | null }> {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw new Error(`The server answered with ${response.status}`);
  return response.json();
}

function post(path: string, body: object): Promise<Response> {
  return fetch(`/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
