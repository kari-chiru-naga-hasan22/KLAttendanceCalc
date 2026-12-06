import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, KeyRound, Loader2, Moon, RefreshCw, ShieldCheck, Sun } from "lucide-react";
import { MadeBySunnyBadge } from "@/components/MadeBySunnyBadge";

interface LoginPageProps {
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onSuccess: (user: { student_name: string; university_id: string }) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  theme,
  onToggleTheme,
  onSuccess,
}) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [captcha, setCaptcha] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parseJsonSafe = async (res: Response) => {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { detail: text || `Request failed (${res.status})` };
    }
  };

  const loadCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      const res = await fetch("/api/auth/captcha", { credentials: "include" });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        throw new Error(data?.detail || "Unable to load CAPTCHA");
      }
      setCaptchaImage(data.image_data_url);
      setCaptchaToken(data.captcha_token);
      setCaptcha("");
    } catch (err: any) {
      setError(err?.message || "Unable to load CAPTCHA from KLERP");
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCaptcha();
  }, [loadCaptcha]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          username: username.trim(),
          password,
          captcha: captcha.trim(),
          captcha_token: captchaToken,
        }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        void loadCaptcha();
        throw new Error(data?.detail || "Login failed");
      }
      onSuccess({
        student_name: data.student_name || username.trim(),
        university_id: data.university_id || username.trim(),
      });
    } catch (err: any) {
      setError(err?.message || "Unable to sign into KLERP");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-between p-4 sm:p-6">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-surface-1 text-ink-secondary hover:border-hairline-strong hover:text-ink-primary"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4 text-brass" />
          ) : (
            <Moon className="h-4 w-4 text-emerald" />
          )}
        </button>
      </div>

      <div className="mx-auto w-full max-w-md space-y-4 my-4">
        <div className="rounded-2xl border border-hairline-strong bg-surface-1 p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald/35 bg-emerald/10 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>100% Stateless · Direct KLERP</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-primary">
            KL Attendance &amp; TCBR Simulator
          </h1>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Sign in with your KL ERP credentials to load your live Attendance Register and toggle{" "}
            <span className="font-mono text-ink-primary">Fr Date (N ↔ Y)</span> per component.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-status-danger/40 bg-status-danger/10 p-3 flex items-start gap-2.5 text-xs text-status-danger">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              University ID
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. 2400030104"
              autoComplete="username"
              className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono text-sm text-ink-primary placeholder:text-ink-muted focus:border-emerald focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              KLERP Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted focus:border-emerald focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              Verification CAPTCHA
            </label>
            <div className="flex items-center gap-2.5">
              <div className="flex h-11 min-w-[140px] items-center justify-center overflow-hidden rounded-xl border border-hairline bg-white px-2">
                {captchaLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-neutral-500" />
                ) : captchaImage ? (
                  <img
                    src={captchaImage}
                    alt="KLERP CAPTCHA"
                    className="h-9 w-auto object-contain"
                  />
                ) : (
                  <span className="font-mono text-[10px] text-neutral-500">Unavailable</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void loadCaptcha()}
                disabled={captchaLoading}
                aria-label="Refresh CAPTCHA"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-hairline bg-canvas text-ink-secondary hover:border-hairline-strong hover:text-ink-primary disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${captchaLoading ? "animate-spin" : ""}`} />
              </button>
              <input
                type="text"
                required
                value={captcha}
                onChange={(e) => setCaptcha(e.target.value)}
                placeholder="Enter code"
                autoComplete="off"
                className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono text-sm text-ink-primary placeholder:text-ink-muted focus:border-emerald focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || captchaLoading || !captchaToken}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald px-4 py-3 font-mono text-xs font-bold text-canvas hover:opacity-90 disabled:opacity-60 transition-all"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Signing into KLERP...</span>
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4" />
                <span>Sign In to Attendance Register</span>
              </>
            )}
          </button>
        </form>

          <div className="border-t border-hairline pt-4 font-mono text-[10px] text-ink-muted flex items-center justify-between">
            <span>Weights: L=100 · T=100 · P=50 · S=25</span>
            <span>Ceiling Rounding</span>
          </div>
        </div>

        <div className="flex justify-center">
          <MadeBySunnyBadge />
        </div>
      </div>

      <div className="text-center font-mono text-[11px] text-ink-muted">
        Encrypted HttpOnly session cookies · Zero database
      </div>
    </div>
  );
};
