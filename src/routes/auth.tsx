import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { OnboardingFlow } from "@/components/OnboardingFlow";
import { readDeviceText, writeDeviceText } from "@/lib/device-storage";
import { KeyRound, Loader2, Mic } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { SavePassword } from "@capgo/capacitor-autofill-save-password";

import { supabase } from "@/integrations/supabase/client";
import { signInWithProvider } from "@/lib/native-oauth";
import { authRedirectUrl, recoveryRedirectUrl } from "@/lib/auth-deep-link";
import { requestPasswordReset } from "@/lib/account-password";
import { watchOAuthLoading } from "@/lib/oauth-loading";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — InstaQuote" },
      {
        name: "description",
        content:
          "Sign in to InstaQuote to save your contractor quotes to the cloud and pick them up on any device.",
      },
      { property: "og:title", content: "Sign in — InstaQuote" },
      {
        property: "og:description",
        content: "Save your contractor quotes to the cloud and pick them up on any device.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { signup?: boolean } => search["signup"] === true || search["signup"] === "true" ? { signup: true } : {},
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [mode, setMode] = useState<"signin" | "signup">(search.signup ? "signup" : "signin");
  const [ready, setReady] = useState(false);
  const [introSeen, setIntroSeen] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [savedEmail, setSavedEmail] = useState("");
  const [oauthProvider, setOAuthProvider] = useState<"google" | "apple" | null>(null);
  const oauthCleanup = useRef<(() => void) | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { oauthCleanup.current?.(); }, []);
  useEffect(() => {
    if (!oauthProvider || !Capacitor.isNativePlatform()) return;
    let active = true;
    let remove: (() => void) | undefined;
    void import("@capacitor/browser").then(({ Browser }) => Browser.addListener("browserFinished", () => oauthCleanup.current?.()))
      .then((handle) => { if (active) remove = () => { void handle.remove(); }; else void handle.remove(); })
      .catch(() => undefined);
    return () => { active = false; remove?.(); };
  }, [oauthProvider]);

  const sendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await requestPasswordReset(supabase.auth, email, recoveryRedirectUrl());
      setResetSent(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't send the reset email. Please try again.");
    } finally { setBusy(false); }
  };

  useEffect(() => {
    setIntroSeen(readDeviceText("has_seen_onboarding") === "true");
    const remembered = readDeviceText("instaquote:lastSignInEmail") ?? "";
    setSavedEmail(remembered);
    setEmail(remembered);
    supabase.auth.getSession().then(({ data: { session } }) => {
      setReady(true);
      if (session) navigate({ to: "/", replace: true });
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
        if (session.user.email) writeDeviceText("instaquote:lastSignInEmail", session.user.email.trim());
        navigate({ to: "/", replace: true });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [navigate]);

  // Offer to save credentials to iCloud Keychain on native iOS; never block login on dismissal/error.
  const offerKeychainSave = async (userEmail: string, userPassword: string) => {
    if (Capacitor.getPlatform() !== "ios") return;
    try {
      await SavePassword.promptDialog({
        username: userEmail,
        password: userPassword,
        url: "instaquote.hkosolutions.ca",
        title: "InstaQuote Pro",
      });
    } catch (err) {
      // Never block sign-in on this, but surface the reason: a silent catch here
      // hides entitlement/associated-domain failures behind "user dismissed it".
      console.warn("Keychain save prompt failed", err);
    }
  };

  // On native iOS ask the OS for the credential directly (Face ID / Touch ID sheet):
  // the QuickType bar matches by page origin, so a credential saved for the hosted
  // domain is never offered against this webview's localhost origin. Everywhere else
  // — and when the sheet is cancelled — fall back to quick-filling the remembered
  // email and opening the password field so the device can suggest it.
  const useSavedPassword = async () => {
    if (Capacitor.getPlatform() === "ios") {
      let credential: { username?: string; password?: string } | undefined;
      try {
        credential = await SavePassword.readPassword();
      } catch (err) {
        // Cancelling the system sheet rejects too, so stay quiet unless debugging.
        console.warn("Saved password lookup failed or was cancelled", err);
      }
      const keychainEmail = credential?.username?.trim();
      const keychainPassword = credential?.password;
      if (keychainEmail && keychainPassword) {
        setEmail(keychainEmail);
        setPassword(keychainPassword);
        setBusy(true);
        const { error } = await supabase.auth.signInWithPassword({
          email: keychainEmail,
          password: keychainPassword,
        });
        setBusy(false);
        if (error) toast.error(error.message || "That saved password didn't work. Try typing it instead.");
        else writeDeviceText("instaquote:lastSignInEmail", keychainEmail);
        return;
      }
    }
    if (savedEmail) setEmail(savedEmail.trim());
    passwordRef.current?.focus();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "signup" && password !== confirmPassword) { toast.error("Passwords do not match."); return; }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: authRedirectUrl(), data: { trade: readDeviceText("instaquote:trade") ?? "" } },
        });
        if (error) throw error;
        // An already-registered email returns a user with no identities and no email is sent.
        if (data.user && (data.user.identities?.length ?? 0) === 0) {
          toast.error("An account with this email already exists. Sign in instead, or reset your password.");
          setMode("signin");
          return;
        }
        if (data.session) {
          await offerKeychainSave(email.trim(), password);
          await navigate({ to: "/", replace: true });
        } else setCheckEmail(true);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        writeDeviceText("instaquote:lastSignInEmail", email.trim());
        await offerKeychainSave(email.trim(), password);
      }
    } catch (err: any) {
      toast.error(err?.message ?? "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const social = async (provider: "google" | "apple") => {
    if (oauthProvider) return;
    setOAuthProvider(provider);
    const cleanup = watchOAuthLoading(window, () => {
      if (oauthCleanup.current === cleanup) oauthCleanup.current = null;
      setOAuthProvider(null);
    }, () => {
      toast.info("Sign-in is taking longer than expected. You can try again.");
    });
    oauthCleanup.current = cleanup;
    try {
      await signInWithProvider(provider);
      if (!Capacitor.isNativePlatform()) cleanup();
    } catch (err: any) {
      if (oauthCleanup.current === cleanup) {
        cleanup();
        toast.error(err?.message ?? "Sign-in failed");
      }
    }
  };

  if (!ready) return <div role="status" className="startup-screen flex min-h-dvh items-center justify-center bg-background"><Loader2 className="size-6 animate-spin" /></div>;
  if (!introSeen) return <OnboardingFlow beforeAccount onDone={async () => { writeDeviceText("has_seen_onboarding", "true"); setIntroSeen(true); setMode("signup"); }} onRestore={async () => false} onSignIn={() => { setIntroSeen(true); setMode("signin"); }} />;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-[430px] px-4 py-10">
        <Link to="/" className="label-mono tracking-[0.22em]">
          ← InstaQuote
        </Link>
        {mode === "signup" && <div className="mt-5 grid size-14 place-items-center rounded-lg bg-primary text-primary-foreground"><Mic className="size-7" /></div>}
        <h1 className={mode === "signup" ? "mt-4 text-3xl font-bold text-primary" : "mt-4 text-2xl font-bold"}>
          {mode === "signin" ? "Sign in to save quotes" : "Create your account"}
        </h1>
        <p className="mt-1 text-sm text-inksoft">
          Your quotes stay on your account — ready on the truck, the office, or a client's kitchen
          table.
        </p>

        {forgot ? (
          <div className="mt-6 rounded-2xl bg-card p-4 ring-1 ring-black/5">
            <p className="text-sm font-semibold">Reset your password</p>
            {resetSent ? (
              <p className="mt-1 text-sm text-inksoft">If an account exists for {email}, we sent a link to choose a new password. Check your spam folder if you don't see it.</p>
            ) : (
              <form onSubmit={sendReset} className="mt-3 grid gap-3">
                <label className="block">
                  <span className="label-mono">Email</span>
                  <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. you@yourbusiness.com" className="field mt-1" />
                </label>
                <Button type="submit" disabled={busy} className="min-h-12 w-full">{busy ? "Sending…" : "Send reset link"}</Button>
              </form>
            )}
            <Button type="button" variant="ghost" className="mt-2 w-full text-sm underline" onClick={() => { setForgot(false); setResetSent(false); setMode("signin"); }}>Back to sign in</Button>
          </div>
        ) : checkEmail ? (
          <div className="mt-6 rounded-2xl bg-card p-4 ring-1 ring-black/5">
            <p className="text-sm font-semibold">Check your email</p>
            <p className="mt-1 text-sm text-inksoft">
              We sent a confirmation link to {email}. Click it, then come back and sign in.
            </p>
            <p className="mt-2 text-xs text-inksoft">Don't see it? Check your spam or junk folder.</p>
            <Button type="button" variant="outline" disabled={busy} className="mt-3 min-h-12 w-full" onClick={async () => {
              setBusy(true);
              const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: authRedirectUrl() } });
              setBusy(false);
              if (error) toast.error(error.message || "Couldn't resend the email. Please try again shortly.");
              else toast.success(`Verification email sent again to ${email}.`);
            }}>{busy ? "Sending…" : "Resend verification email"}</Button>
            <Button type="button" variant="ghost" className="mt-2 w-full text-sm underline" onClick={() => { setCheckEmail(false); setMode("signin"); }}>Back to sign in</Button>
          </div>
        ) : (
          <>
            <div className="mt-6 grid gap-3 rounded-2xl bg-sand/60 p-3 ring-1 ring-line">
              <Button variant="outline"
                disabled={busy || oauthProvider !== null} aria-busy={oauthProvider === "google"}
                onClick={() => void social("google")}
                className="clay-shadow min-h-14 w-full rounded-xl bg-card px-4 text-sm font-semibold ring-1 ring-line active:translate-y-0.5"
              >
                {oauthProvider === "google" && <Loader2 className="size-4 animate-spin" />} Continue with Google
              </Button>
              <Button variant="outline" disabled={busy || oauthProvider !== null} aria-busy={oauthProvider === "apple"} onClick={() => void social("apple")} className="min-h-14 w-full bg-foreground text-background">
                {oauthProvider === "apple" && <Loader2 className="size-4 animate-spin" />} Continue with Apple
              </Button>
            </div>

            <div className="my-7 flex items-center gap-3">
              <span className="h-px flex-1 bg-line" />
              <span className="label-mono">or email</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            {mode === "signin" && (savedEmail || Capacitor.getPlatform() === "ios") && (
              <Button type="button" variant="ghost" onClick={() => void useSavedPassword()}
                className="mb-4 min-h-12 w-full rounded-xl border border-dashed border-clay/50 bg-clay/10 px-4 text-sm font-semibold text-ink hover:bg-clay/20 hover:text-ink active:translate-y-0.5">
                <KeyRound className="size-4 text-claydeep" /> Use saved password
              </Button>
            )}

            <form onSubmit={submit} className="grid gap-3">
              <label className="block">
                <span className="label-mono">Email</span>
                <input
                  type="email"
                  required
                  id="username"
                  name="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (mode === "signin") writeDeviceText("instaquote:lastSignInEmail", e.target.value.trim());
                  }}
                  className="field mt-1"
                />
              </label>
              <label className="block">
                <span className="label-mono">Password</span>
                <input
                  type="password"
                  required
                  id="password"
                  name="password"
                  ref={passwordRef}
                  minLength={6}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="field mt-1"
                />
              </label>
              {mode === "signin" && <button type="button" onClick={() => setForgot(true)} className="-mt-1 justify-self-end text-sm font-semibold underline underline-offset-4">Forgot Password?</button>}
              {mode === "signup" && <label className="block">
                <span className="label-mono">Confirm password</span>
                <input type="password" name="confirm-password" required minLength={6} autoComplete="new-password" value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)} className="field mt-1" />
              </label>}
              <Button
                type="submit"
                disabled={busy}
                className="clay-shadow-leaf mt-2 min-h-14 w-full rounded-xl bg-leaf px-4 text-sm font-semibold text-cream active:translate-y-0.5 disabled:opacity-60"
              >
                {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
              </Button>
            </form>

            <Button variant="ghost"
              onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
              className="mt-4 w-full text-sm font-semibold underline underline-offset-4"
            >
              {mode === "signin"
                ? "New here? Create an account"
                : "Already have an account? Sign in"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
