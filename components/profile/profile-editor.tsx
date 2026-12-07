"use client";

import { useState, type FormEvent } from "react";

type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; message: string }
  | { status: "error"; message: string };

type ProfileResponse = {
  profile?: { statement: string; version: number };
  changed?: boolean;
  queued?: number;
  error?: string;
};

function describeSaved({ changed, queued = 0 }: ProfileResponse) {
  if (!changed) {
    return "Nothing changed.";
  }

  if (queued === 0) {
    return "Saved. New papers are judged against this from now on.";
  }

  return `Saved. ${queued} waiting ${queued === 1 ? "paper is" : "papers are"} being judged again; none is read a second time.`;
}

export function ProfileEditor({
  initialStatement,
  maxLength,
}: {
  initialStatement: string;
  maxLength: number;
}) {
  const [statement, setStatement] = useState(initialStatement);
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveState({ status: "saving" });

    try {
      const response = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ statement }),
      });
      const result = (await response.json()) as ProfileResponse;

      if (!response.ok) {
        setSaveState({
          status: "error",
          message: result.error ?? "The profile could not be saved.",
        });
        return;
      }

      setSaveState({ status: "saved", message: describeSaved(result) });
    } catch {
      setSaveState({
        status: "error",
        message: "The profile could not be saved. Check your connection.",
      });
    }
  }

  return (
    <form onSubmit={saveProfile} className="mt-6 flex flex-col gap-3">
      <label
        htmlFor="interest-profile"
        className="text-sm font-medium text-[var(--desk-ink)]"
      >
        What you want to read, and what you skip
      </label>
      <textarea
        id="interest-profile"
        value={statement}
        maxLength={maxLength}
        rows={10}
        onChange={(event) => {
          setStatement(event.target.value);
          setSaveState({ status: "idle" });
        }}
        placeholder="I follow work on … I usually skip …"
        className="w-full rounded-lg border border-[var(--desk-border)] bg-[var(--desk-surface)] p-4 text-base leading-7 text-[var(--desk-ink)] outline-none transition placeholder:text-[var(--desk-muted)] focus:border-[var(--desk-accent)]"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={
            saveState.status === "saving" || statement.trim().length === 0
          }
          className="min-h-10 rounded-md bg-[var(--desk-accent)] px-4 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saveState.status === "saving" ? "Saving" : "Save profile"}
        </button>
        <p
          aria-live="polite"
          className={`text-sm ${
            saveState.status === "error"
              ? "text-[var(--desk-danger)]"
              : "text-[var(--desk-muted)]"
          }`}
        >
          {saveState.status === "saved" || saveState.status === "error"
            ? saveState.message
            : null}
        </p>
      </div>
    </form>
  );
}
