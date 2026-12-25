import { FormEvent, useEffect, useRef, useState } from "react";
import { api, errText } from "../api";
import { User } from "../types";
import { ErrorNote, Field } from "../ui";

declare global {
  interface Window { DTFrameLogin?: (el: unknown, params: unknown, ok: (r: { redirectUrl: string }) => void, err: (e: unknown) => void) => void; dd?: any }
}

interface DtConfig { clientId: string; corpId: string; redirectUri: string; state: string }

const loadScript = (src: string) => new Promise<void>((resolve, reject) => {
  const s = document.createElement("script"); s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error("script")); document.head.appendChild(s);
});

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dt, setDt] = useState<DtConfig | null>(null);
  const [dtFallback, setDtFallback] = useState(false);
  const [h5Status, setH5Status] = useState<"idle" | "trying" | "failed">("idle");
  const qrRef = useRef<HTMLDivElement>(null);

  // 钉钉工作台 H5 微应用免登：在钉钉内打开时自动取授权码换登录态，无需扫码/输密码。
  useEffect(() => {
    if (!/DingTalk/i.test(navigator.userAgent)) return;
    let cancelled = false;
    setH5Status("trying");
    (async () => {
      try {
        const cfgRes = await fetch("/auth/dingtalk/config");
        if (!cfgRes.ok) throw new Error("config");
        const cfg: DtConfig = await cfgRes.json();
        await loadScript("https://g.alicdn.com/dingding/dingtalk-jsapi/3.0.25/dingtalk.open.js");
        const dd = window.dd;
        if (!dd) throw new Error("jsapi");
        const authCode = await new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("timeout")), 15000);
          const ok = (r: any) => { clearTimeout(timer); resolve(r?.code || r?.authCode); };
          const fail = (e: any) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error("authcode")); };
          dd.ready(() => {
            try {
              if (typeof dd.getAuthCode === "function") dd.getAuthCode({ corpId: cfg.corpId }).then(ok).catch(fail);
              else dd.runtime.permission.requestAuthCode({ corpId: cfg.corpId, onSuccess: ok, onFail: fail });
            } catch (e) { fail(e); }
          });
          dd.error(fail);
        });
        if (cancelled || !authCode) throw new Error("no_code");
        const r = await api.post<{ user: User }>("/auth/dingtalk/h5-login", { authCode });
        if (!cancelled) onLogin(r.user);
      } catch { if (!cancelled) setH5Status("failed"); }
    })();
    return () => { cancelled = true; };
  }, [onLogin]);

  useEffect(() => {
    let cancelled = false;
    fetch("/auth/dingtalk/config").then(async (r) => {
      if (!r.ok) return;
      const cfg: DtConfig = await r.json();
      if (cancelled) return;
      setDt(cfg);
      const mobile = /DingTalk|Mobile|Android|iPhone/i.test(navigator.userAgent);
      if (mobile) { setDtFallback(true); return; }
      const script = document.createElement("script");
      script.src = "https://g.alicdn.com/dingding/h5-dingtalk-login/0.21.0/ddlogin.js";
      script.onload = () => {
        if (cancelled || !qrRef.current || !window.DTFrameLogin) { setDtFallback(true); return; }
        try {
          window.DTFrameLogin(
            { id: "dingtalk-qr", width: 280, height: 280 },
            {
              redirect_uri: encodeURIComponent(cfg.redirectUri), client_id: cfg.clientId,
              scope: "openid", response_type: "code", state: cfg.state, prompt: "consent",
              org_type: "management", corpId: cfg.corpId,
            },
            ({ redirectUrl }) => { window.location.href = redirectUrl; },
            () => setDtFallback(true),
          );
        } catch { setDtFallback(true); }
      };
      script.onerror = () => setDtFallback(true);
      document.head.appendChild(script);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await api.post<{ user: User }>("/api/auth/login", { username, password });
      onLogin(r.user);
    } catch (err) { setError(errText(err)); }
    finally { setBusy(false); }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <span className="brand-mark big">伴</span>
          <h1>伴圆CRM</h1>
          <p>千问个人版 · 客户 / 商机 / 合同 / 回款</p>
        </div>
        {h5Status === "trying" && (
          <div className="info-note" style={{ textAlign: "center" }}>钉钉免登中，正在进入系统…</div>
        )}
        {dt && (
          <div className="dt-login">
            <div className="dt-title">钉钉扫码登录</div>
            {!dtFallback ? <div id="dingtalk-qr" ref={qrRef} className="dt-qr" /> : null}
            <a className="btn btn-block dt-fallback" href="/auth/dingtalk/start">在钉钉中打开并登录</a>
            <div className="login-divider"><span>或使用账号密码</span></div>
          </div>
        )}
        <form onSubmit={submit}>
          <Field label="用户名">
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="请输入用户名" />
          </Field>
          <Field label="密码">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="请输入密码" />
          </Field>
          <ErrorNote text={error} />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "登录中…" : "登 录"}</button>
        </form>
        <p className="login-note">账号由管理员在「设置 → 人员管理」中创建</p>
      </div>
    </div>
  );
}