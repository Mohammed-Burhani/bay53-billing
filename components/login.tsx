"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, CornerDownLeft, Eye, EyeOff, LockKeyhole, ReceiptText } from "lucide-react";
import { demoLogin, signIn } from "@/lib/workspace";
import { Brand } from "./billing-ui";
import { Button } from "./ui/button";

export function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      if (!signIn(username, password)) setError("Username or password is incorrect.");
    } catch {
      setError("Allow browser storage to open the demo workspace.");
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
          <h1>Sign in to Bay53</h1>
          <p>Open your billing workspace.</p>
          <form className="login-form" onSubmit={submit}>
            <label>Username<input required autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} placeholder="Enter username" /></label>
            <label>Password<span className="password-input"><input required autoComplete="current-password" type={reveal ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter password" /><Button type="button" variant="ghost" size="icon" aria-label={reveal ? "Hide password" : "Show password"} onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff size={17}/> : <Eye size={17}/>}</Button></span></label>
            {error && <p role="alert" className="form-error">{error}</p>}
            <Button type="submit" variant="default" className="sign-in-button">Sign in <ArrowRight size={18} /></Button>
          </form>
          <div className="demo-hint">
            <div><strong>Try the demo</strong><span><code>demo</code> / <code>bay53</code></span></div>
            <Button type="button" variant="outline" size="sm" onClick={() => { setUsername(demoLogin.username); setPassword(demoLogin.password); setError(""); }}>Fill credentials</Button>
          </div>
        </div>
        <p className="login-disclaimer">Prototype workspace · Data stays in this browser</p>
      </section>
    </main>
  );
}
