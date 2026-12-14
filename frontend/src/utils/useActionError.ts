import { useState } from "react";

/** Runs a UI action and keeps its failure message so the screen can show it instead of failing silently. */
export function useActionError() {
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setError("");
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      return false;
    }
  }

  return { error, run, clear: () => setError("") };
}
