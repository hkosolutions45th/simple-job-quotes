<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Treat the AI quote result as one structured object containing synchronized line items and client details; scope summaries are intentionally excluded.
- Access device storage through the browser-safe storage helpers from effects or event handlers; defer persistence until restoration finishes to avoid overwriting saved state during hydration.
- Keep saved-quote device caches scoped to the signed-in user, with Cloud as the authoritative store, so history survives restarts without exposing another user's records.
- Clone quotes through the shared duplication helper before inserting a new Cloud record, so identity and private client data never carry into duplicates.
- Treat the Capacitor root configuration as packaging preparation only; preserve the TanStack Start server runtime and do not assume its output is a standalone native web bundle.
- Saved clients and business profile sync to the signed-in user's account (Cloud authoritative on load) with device storage as offline cache — so data follows the user across domains and devices.
- Long-form legal/policy pages render through the shared legal document shell and their back control deep-links to the dashboard with a settings query flag that opens Account Settings once the account profile has loaded; keep that flag's search validation on the index route so the return path works from any entry point.
- Store per-quote validity with the quote customer JSON and normalize it through shared quote helpers; this preserves legacy records and synchronizes preview, PDF, email, and duplication without schema changes.
- Resolve directory clients through the shared identity helper, prioritizing selected IDs and nonempty emails before names, so renames do not become inserts.
- Business Information and Account Settings use separate dialogs; profile/account actions must not submit business edits.

- RevenueCat: `src/lib/revenuecat.ts` owns Purchases setup; it lazy-imports `@revenuecat/purchases-capacitor` and configures only when `Capacitor.getPlatform() === "ios"`, so the web/SSR bundle never loads the SDK. Call `initRevenueCat()` once at app launch; never statically import the SDK from a route.
- Account access uses a Cloud profile completion flag and serialized RevenueCat identity checks before rendering onboarding; entitlement state is account-scoped and never inferred from device completion caches, preventing cross-account access and repeat paywalls.
- Pre-account onboarding is presentation-only; only a verified RevenueCat purchase may write account onboarding completion, so introduction caches cannot unlock account access.
- Format client addresses and postal codes through shared quote helpers across editor, email, and PDF; keep legacy customers without a province readable.
- Pass contractor addresses as separate fields and use the shared address-line formatter in document previews, exported PDFs, and email HTML to keep their layout synchronized.
- Remember only the sign-in email in a dedicated device-storage key that survives sign-out but is cleared with all device data on account deletion; never persist passwords.
- Amount edits convert through the existing unit-rate-to-USD path, preserving one authoritative base price across currencies.
- Self-account deletion revalidates the authenticated caller before lazily loading the privileged client, clears owned rows through a service-only SQL function, then deletes that caller's auth account; never accept a target user ID from the browser.
- Native OAuth opens the published managed broker in Capacitor Browser and returns through the registered auth deep link; web OAuth retains the managed iframe-safe helper because local shells do not host /~oauth.
- Account deletion uses a bearer-verified CORS HTTP endpoint and hosted native URL, not local-shell RPC; this avoids native routing and cross-origin RPC failures without relaxing server-function CSRF protection.
- Quote emails go through the plain HTTP route `/api/public/send-quote-email` (bearer token verified in the handler, CORS enabled) using shared payload/response helpers; the browser calls it via an absolute published URL on native so the iOS app can reach it, and every failure returns readable JSON instead of a sanitized RPC error. Reply routing comes from the verified user only.
- All PDF exports share the browser PDF builder, which bounds logo rasters before embedding and checks attachment size before returning, preventing oversized email requests.
- Auth emails redirect via `authRedirectUrl()` (instaquote://auth-callback on native iOS, web origin otherwise) and the root route consumes incoming deep links; keeps confirmation/reset links returning into the app.
- Successful native auth callbacks refetch the user and refresh the persisted auth session before navigation; mounted account fields synchronize from refreshed user props so confirmed email changes do not revert.
- Serve the Apple association document from the extensionless public file with matching JSON headers in Vite preview and Nitro route rules, so Apple can read the same association document in development and production.
- Use shared legal URL constants and LegalLink for external policy/EULA links; lazy-load Capacitor Browser on native and retain safe new-tab anchors on web to avoid local-shell navigation.
