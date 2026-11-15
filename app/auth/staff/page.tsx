import type { Metadata } from "next";
import { TeamSignIn } from "@/components/team-sign-in";

// Kept out of search engines, and out of the Referer header of anything the page opens.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Bus company staff and field agents; reached only at its secret address (proxy.ts). */
export default function StaffLoginPage() {
  return <TeamSignIn account="team" />;
}
