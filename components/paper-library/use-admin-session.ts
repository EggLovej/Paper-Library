"use client";

import { FormEvent, useEffect, useState } from "react";

import { requestJson } from "./api-client";

export function useAdminSession() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSessionReady, setIsSessionReady] = useState(false);
  const [adminPassword, setAdminPassword] = useState("");
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [isAuthBusy, setIsAuthBusy] = useState(false);

  useEffect(() => {
    let ignore = false;

    async function loadSession() {
      try {
        const result = await requestJson<{ isAdmin?: boolean }>(
          "/api/auth/session",
          undefined,
          "The curator session could not be loaded.",
        );

        if (!ignore) {
          setIsAdmin(Boolean(result.isAdmin));
        }
      } catch {
        if (!ignore) {
          setIsAdmin(false);
        }
      } finally {
        if (!ignore) {
          setIsSessionReady(true);
        }
      }
    }

    void loadSession();

    return () => {
      ignore = true;
    };
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsAuthBusy(true);
    setAuthMessage(null);

    try {
      const result = await requestJson<{ isAdmin?: boolean }>(
        "/api/auth/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: adminPassword }),
        },
        "Login failed.",
      );

      if (!result.isAdmin) {
        setAuthMessage("Login failed.");
        return;
      }

      setIsAdmin(true);
      setAdminPassword("");
      setAuthMessage(null);
    } catch (error) {
      setAuthMessage(
        error instanceof Error
          ? error.message
          : "Could not reach the login endpoint.",
      );
    } finally {
      setIsAuthBusy(false);
    }
  }

  async function handleLogout(onBeforeLogout?: () => void) {
    setIsAuthBusy(true);
    onBeforeLogout?.();
    setIsAdmin(false);

    try {
      await requestJson(
        "/api/auth/logout",
        { method: "POST" },
        "The curator session could not be closed.",
      );
      setAuthMessage(null);
    } catch (error) {
      setAuthMessage(
        error instanceof Error
          ? error.message
          : "The curator session could not be closed.",
      );
    } finally {
      setIsAuthBusy(false);
    }
  }

  return {
    adminPassword,
    authMessage,
    handleLogin,
    handleLogout,
    isAdmin,
    isAuthBusy,
    isSessionReady,
    setAdminPassword,
  };
}
