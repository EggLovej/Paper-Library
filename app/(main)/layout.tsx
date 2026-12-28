import { Shell } from "@/components/shell/shell";
import { isOwnerSignedIn } from "@/lib/auth/session";
import { getErrorMessage } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadShellCounts } from "@/lib/triage/load";

// The screens of the second interface share one frame. The counts next to
// the tabs are the owner's, so they are loaded for the owner only.
export default async function MainLayout({ children }: LayoutProps<"/">) {
  const signedIn = await isOwnerSignedIn();
  const supabase = signedIn ? createSupabaseServerClient() : null;
  // A screen is still usable without the numbers.
  const counts = supabase
    ? await loadShellCounts(supabase).catch((error: unknown) => {
        console.error("The tab counts could not be loaded", {
          error: getErrorMessage(error, "Unknown error."),
        });

        return null;
      })
    : null;

  return (
    <Shell signedIn={signedIn} counts={counts}>
      {children}
    </Shell>
  );
}
