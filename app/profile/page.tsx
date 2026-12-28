import { redirect } from "next/navigation";

// The interest profile moved into Settings.
export default function ProfilePage() {
  redirect("/settings");
}
