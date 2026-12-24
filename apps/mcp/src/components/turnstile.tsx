"use client";

import Script from "next/script";

/**
 * Cloudflare Turnstile widget (implicit render). The widget writes its token
 * into a hidden input named `captcha_token` inside the surrounding form.
 */
export function Turnstile({ siteKey }: { siteKey: string }) {
  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
      <div
        className="cf-turnstile"
        data-sitekey={siteKey}
        data-response-field-name="captcha_token"
      />
    </>
  );
}
