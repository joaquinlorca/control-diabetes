import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { makeVerifier } from "./auth";

const ISSUER = "https://example-ref.supabase.co/auth/v1";
let verify: ReturnType<typeof makeVerifier>;
let privateKey: CryptoKey;
let otherKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair("ES256")).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "ES256" };
  jwks = createLocalJWKSet({ keys: [jwk] });
  verify = makeVerifier({ issuer: ISSUER, jwks, sessionAlive: async () => true });
});

function token(
  claims: Record<string, unknown>,
  opts: { key?: CryptoKey; iss?: string; aud?: string; exp?: string } = {},
) {
  return new SignJWT({ role: "authenticated", ...claims })
    .setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject("00000000-0000-4000-8000-00000000000a")
    .setIssuer(opts.iss ?? ISSUER)
    .setAudience(opts.aud ?? "authenticated")
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "1h")
    .sign(opts.key ?? privateKey);
}

describe("verifyAccessToken (synthetic keys)", () => {
  it("accepts an OAuth token issued to a client", async () => {
    const t = await token({ client_id: "client-1", scope: "email" });
    const info = await verify(t);
    expect(info).toMatchObject({ token: t, clientId: "client-1", scopes: ["email"] });
    expect(info?.expiresAt).toBeGreaterThan(Date.now() / 1000);
  });

  it("rejects browser session tokens (no client_id)", async () => {
    expect(await verify(await token({}))).toBeUndefined();
  });

  it("rejects bad signature, issuer, audience, expiry, role and anonymous users", async () => {
    const base = { client_id: "client-1" };
    expect(await verify(await token(base, { key: otherKey }))).toBeUndefined();
    expect(
      await verify(await token(base, { iss: "https://evil.example/auth/v1" })),
    ).toBeUndefined();
    expect(await verify(await token(base, { aud: "other" }))).toBeUndefined();
    expect(await verify(await token(base, { exp: "-1m" }))).toBeUndefined();
    expect(await verify(await token({ ...base, role: "service_role" }))).toBeUndefined();
    expect(await verify(await token({ ...base, is_anonymous: true }))).toBeUndefined();
    expect(await verify(undefined)).toBeUndefined();
    expect(await verify("not-a-jwt")).toBeUndefined();
  });
});

describe("revoked connections", () => {
  it("rejects a valid token whose session was revoked in /conexiones", async () => {
    const revoked = makeVerifier({ issuer: ISSUER, jwks, sessionAlive: async () => false });
    expect(await revoked(await token({ client_id: "client-1" }))).toBeUndefined();
  });

  it("only asks Supabase about tokens that already passed local checks", async () => {
    const seen: string[] = [];
    const v = makeVerifier({
      issuer: ISSUER,
      jwks,
      sessionAlive: async (t) => {
        seen.push(t);
        return true;
      },
    });
    const good = await token({ client_id: "client-1" });
    expect(await v(good)).toBeDefined();
    expect(await v(await token({}))).toBeUndefined();
    expect(await v(await token({ client_id: "client-1" }, { key: otherKey }))).toBeUndefined();
    expect(seen).toEqual([good]);
  });
});
