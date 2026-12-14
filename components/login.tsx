"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, CornerDownLeft, Eye, EyeOff, LockKeyhole, ReceiptText } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Brand } from "./billing-ui";
import { Button } from "./ui/button";

export function Login({ client }: { client: SupabaseClient }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("auth")
    ? "This email link could not be used. Try signing in or request a fresh password reset link." : "");
  const [creating, setCreating] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const submitting = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setError("");
    setMessage("");
    setPending(true);
    try {
      const credentials = { email: email.trim(), password };
      if (recovering) {
        const { error } = await client.auth.resetPasswordForEmail(credentials.email, {
          redirectTo: new URL("/auth/callback", window.location.origin).href,
        });
        if (error) throw error;
        setMessage("Check your inbox for a password reset link. Open it in the browser where you requested it.");
      } else if (creating) {
        const { data, error } = await client.auth.signUp({
          ...credentials, options: { emailRedirectTo: new URL("/auth/callback", window.location.origin).href },
        });
        if (error) throw error;
        if (!data.session) setMessage("Check your inbox to confirm your email, then sign in.");
      } else {
        const { error } = await client.auth.signInWithPassword(credentials);
        if (error) throw error;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open your workspace. Try again.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <main className="login-shell" id="main">
      <a href="#sign-in" className="skip-link">Skip to sign in</a>
      <section className="login-intro" aria-label="Bay53 Billing Desk">
        <Brand />
        <div className="login-feature" data-enter>
          <p className="login-kicker"><span /> YOUR BILLING DESK</p>
          <p className="login-headline">From quote<br />to <em>paid.</em></p>
          <p>Keep every document, payment and GST total connected.</p>
          <div className="receipt-stage" aria-hidden="true">
            <div className="receipt-under">
              <span><ReceiptText size={17} /> QUOTATION</span><b>QT-1012</b><i /><i />
            </div>
            <div className="receipt-sheet">
              <div><span><ReceiptText size={17} /> TAX INVOICE</span><strong><i /> PAID</strong></div>
              <b>INV-1048</b>
              <small>Meridian Studio</small>
              <div className="receipt-rule" />
              <div className="receipt-total"><span>Total with GST</span><b>₹39,235.00</b></div>
            </div>
            <div className="receipt-link"><CornerDownLeft size={15} /> Linked to QT-1012</div>
          </div>
        </div>
        <div className="login-foot"><span>QUOTATIONS</span><i /><span>INVOICES</span><i /><span>GST</span></div>
      </section>

      <section className="login-main">
        <div className="mobile-brand"><Brand /></div>
        <div className="sign-in-panel" id="sign-in" tabIndex={-1} data-enter>
          <span className="login-lock"><LockKeyhole size={19} /></span>
          <h1>{recovering ? "Reset your password" : creating ? "Create a Bay53 account" : "Sign in to Bay53"}</h1>
          <p>{recovering ? "Enter the email you use to sign in." : creating ? "Use your work email to get started." : "Open your billing workspace."}</p>
          <form className="login-form" onSubmit={submit}>
            <label>Email<input required type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} placeholder="Enter email" /></label>
            {!recovering && <label>Password<span className="password-input"><input required autoComplete={creating ? "new-password" : "current-password"} minLength={creating ? 8 : undefined} type={reveal ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter password" /><Button type="button" variant="ghost" size="icon" aria-label={reveal ? "Hide password" : "Show password"} onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff size={17}/> : <Eye size={17}/>}</Button></span></label>}
            {error && <p role="alert" className="form-error">{error}</p>}
            {message && <p role="status">{message}</p>}
            <Button type="submit" variant="default" className="sign-in-button" disabled={pending}>{pending ? "Please wait…" : recovering ? "Send reset link" : creating ? "Create account" : "Sign in"} <ArrowRight size={18} /></Button>
            {!recovering && !creating && <Button type="button" variant="ghost" disabled={pending} onClick={() => { setRecovering(true); setPassword(""); setReveal(false); setError(""); setMessage(""); }}>Forgot password?</Button>}
          </form>
          {recovering ? <Button type="button" variant="ghost" disabled={pending} onClick={() => { setRecovering(false); setError(""); setMessage(""); }}>Back to sign in</Button> : <div className="demo-hint">
            <div><strong>{creating ? "Already have an account?" : "New to Bay53?"}</strong></div>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { setCreating(!creating); setPassword(""); setError(""); setMessage(""); }}>{creating ? "Sign in instead" : "Create an account"}</Button>
          </div>}
        </div>
      </section>
    </main>
  );
}

export function NewPassword({ client, done }: { client: SupabaseClient; done: () => void }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (password !== fields.get("repeat")) return setError("The passwords do not match.");
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const { error: updateError } = await client.auth.updateUser({ password });
      if (updateError) throw updateError;
      done();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update your password.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <main className="login-main"><section className="sign-in-panel workspace-message">
    <h1>Choose a new password</h1>
    <form className="login-form" onSubmit={submit}>
      <label>New password<input type="password" name="password" autoComplete="new-password" minLength={8} required disabled={pending} /></label>
      <label>Repeat password<input type="password" name="repeat" autoComplete="new-password" minLength={8} required disabled={pending} /></label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save password and continue"}</Button>
    </form>
  </section></main>;
}
