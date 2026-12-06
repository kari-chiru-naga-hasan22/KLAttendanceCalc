import React, { useEffect, useState } from "react";
import { MadeBySunnyBadge } from "@/components/MadeBySunnyBadge";
import { AttendanceRegisterPage } from "@/pages/AttendanceRegisterPage";
import { LoginPage } from "@/pages/LoginPage";

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("kl_att_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<{ student_name: string; university_id: string } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("kl_att_theme", theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/auth/session", { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated) {
            setUser({
              student_name: data.student_name || data.university_id,
              university_id: data.university_id || "",
            });
          }
        }
      } catch {
        // Unauthenticated
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch {
      // Ignore
    }
    setUser(null);
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-4 p-4 font-mono text-xs text-ink-secondary">
        <span>Checking KLERP session...</span>
        <MadeBySunnyBadge />
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onSuccess={(u) => setUser(u)}
      />
    );
  }

  return (
    <AttendanceRegisterPage
      user={user}
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      onLogout={() => void handleLogout()}
    />
  );
};
