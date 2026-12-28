"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

type ConnectionStatus = {
  configured: boolean;
  connected: boolean;
  botUsername: string | null;
};

type Pairing = {
  botUsername: string;
  link: string;
  code: string;
};

type Activity =
  | { status: "idle" }
  | { status: "working" }
  | { status: "error"; message: string };

// Connects the owner's Telegram chat to the app. The app creates a code, the
// owner sends it to the bot, and from then on the bot talks to that chat only.
export function TelegramConnection({
  initialStatus,
}: {
  initialStatus: ConnectionStatus;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [activity, setActivity] = useState<Activity>({ status: "idle" });
  const isWaitingForChat = pairing !== null && !status.connected;

  // While a code is out, look every few seconds whether it was used.
  useEffect(() => {
    if (!isWaitingForChat) {
      return;
    }

    const interval = window.setInterval(async () => {
      try {
        const response = await fetch("/api/telegram/setup");

        if (response.ok) {
          const next = (await response.json()) as ConnectionStatus;

          if (next.connected) {
            setStatus(next);
            setPairing(null);
          }
        }
      } catch {
        // The next look may succeed.
      }
    }, 3_000);

    return () => {
      window.clearInterval(interval);
    };
  }, [isWaitingForChat]);

  async function connect() {
    setActivity({ status: "working" });

    try {
      const response = await fetch("/api/telegram/setup", { method: "POST" });
      const result = (await response.json()) as Partial<Pairing> & {
        error?: string;
        details?: string;
      };

      if (!response.ok || !result.link || !result.code || !result.botUsername) {
        setActivity({
          status: "error",
          message: [result.error ?? "Telegram could not be set up.", result.details]
            .filter(Boolean)
            .join(" "),
        });
        return;
      }

      setPairing({
        botUsername: result.botUsername,
        link: result.link,
        code: result.code,
      });
      setActivity({ status: "idle" });
    } catch {
      setActivity({
        status: "error",
        message: "Telegram could not be set up. Check your connection.",
      });
    }
  }

  async function disconnect() {
    setActivity({ status: "working" });

    try {
      const response = await fetch("/api/telegram/setup", { method: "DELETE" });

      if (!response.ok) {
        setActivity({
          status: "error",
          message: "Telegram could not be disconnected.",
        });
        return;
      }

      setStatus((current) => ({ ...current, connected: false }));
      setPairing(null);
      setActivity({ status: "idle" });
    } catch {
      setActivity({
        status: "error",
        message: "Telegram could not be disconnected. Check your connection.",
      });
    }
  }

  return (
    <section>
      <h2 className="text-lg font-medium">Telegram</h2>

      {!status.configured ? (
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          Not set up yet. Create a bot with @BotFather in Telegram, add its
          token to Vercel as <code>TELEGRAM_BOT_TOKEN</code> for Production,
          and deploy again. Until then new papers are not announced: they
          wait in the app.
        </p>
      ) : status.connected ? (
        <>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Connected
            {status.botUsername ? ` to @${status.botUsername}` : ""}. Each new
            paper arrives there as a card with Save, Skip and Later.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              size="small"
              disabled={activity.status === "working"}
              onClick={() => void disconnect()}
            >
              Disconnect
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Not connected. Connect your chat to get each new paper as a card
            with Save, Skip and Later. Until then new papers are not
            announced: they wait in the app.
          </p>
          {pairing ? (
            <div className="mt-4 rounded-[14px] border border-ink p-4">
              <p className="text-[15px] leading-relaxed">
                <a
                  href={pairing.link}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline underline-offset-4"
                >
                  Open @{pairing.botUsername} in Telegram
                </a>{" "}
                and press Start.
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                If the link does not open Telegram, send this message to the
                bot yourself:
              </p>
              <p className="mt-1 font-mono text-sm break-all">
                /start {pairing.code}
              </p>
              <p
                aria-live="polite"
                className="mt-3 text-sm text-muted"
              >
                Waiting for your message. The code works once, for 15 minutes.
              </p>
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              variant="filled"
              disabled={activity.status === "working"}
              onClick={() => void connect()}
            >
              {pairing ? "Create a new code" : "Connect Telegram"}
            </Button>
          </div>
        </>
      )}

      {activity.status === "error" ? (
        <p aria-live="polite" className="mt-3 text-sm">
          {activity.message}
        </p>
      ) : null}
    </section>
  );
}
