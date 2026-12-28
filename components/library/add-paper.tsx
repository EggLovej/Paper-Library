"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import { addPaper } from "@/app/(main)/paper-actions";
import { Button } from "@/components/ui/button";
import { FIELD } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";

// The owner's way to add a paper by hand: paste its address, and its page
// opens while it is being read.
export function AddPaper() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isAdding, startAdding] = useTransition();

  function close() {
    setOpen(false);
    setProblem(null);
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    startAdding(async () => {
      const result = await addPaper(address);

      if (result.ok) {
        setAddress("");
        setOpen(false);
        router.push(`/paper/${result.arxivId}`);
        return;
      }

      if (result.reason === "signed_out") {
        router.push("/login?next=/library");
        return;
      }

      setProblem(result.message ?? "The paper could not be added. Try again.");
    });
  }

  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>
        Add a paper
      </Button>
      <Sheet open={open} title="Add a paper" onClose={close}>
        <form onSubmit={add}>
          <p className="text-[15px] leading-relaxed text-muted">
            Paste the address of a paper on arXiv or Scholar Inbox. It is read
            in a few minutes and then waits in Triage.
          </p>
          <input
            type="url"
            inputMode="url"
            required
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            aria-label="Address of the paper"
            data-autofocus
            placeholder="https://arxiv.org/abs/…"
            className={`${FIELD} mt-4`}
          />
          <p aria-live="polite" className="mt-2 min-h-5 text-sm">
            {problem}
          </p>
          <Button
            type="submit"
            variant="filled"
            disabled={isAdding || address.trim().length === 0}
            className="mt-2 w-full"
          >
            {isAdding ? "Adding" : "Add"}
          </Button>
        </form>
      </Sheet>
    </>
  );
}
