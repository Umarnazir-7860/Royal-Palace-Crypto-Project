import { redirect } from "next/navigation";
import { getAdminDashboardData } from "@/lib/admin/dashboard";
import { AdminDashboard } from "@/app/admin/admin-dashboard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  let data;
  try {
    data = await getAdminDashboardData();
  } catch (error) {
    console.error("Could not load admin dashboard:", error);
    const details = error instanceof Error ? error.message : "Unknown data loading error.";
    const transactionsUnavailable = details.includes("public.transactions")
      || details.includes("mining transactions");
    const referralDetailsUnavailable = details.includes("referral member details")
      || details.includes("admin_get_referral_details");
    return (
      <main className="mx-auto max-w-3xl rounded-2xl border border-red-400/20 bg-red-400/[0.05] p-6">
        <h1 className="text-xl font-semibold text-white">Admin dashboard unavailable</h1>
        <p className="mt-2 text-sm leading-6 text-white/65">
          {transactionsUnavailable
            ? "The mining activity log is unavailable because Supabase cannot find public.transactions. Run db/migrations/20261018_daily_bitcoin_mining.sql in the Supabase SQL Editor. If the table already exists, run NOTIFY pgrst, 'reload schema'; and refresh this page."
            : referralDetailsUnavailable
              ? "Supabase could not load referral member details. Check Technical details below: if the function is missing, run db/migrations/20261019_admin_referral_details.sql in the SQL Editor, then reload the API schema cache. If it reports Admin access required, confirm this signed-in account has role = 'admin'."
              : "Could not load admin data. Check that all database migrations have been applied and that your signed-in account still has the admin role."}
        </p>
        <details className="mt-4 text-xs text-white/45">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-black/20 p-3">
            {details || "No technical error message was returned. Check the server logs for the request."}
          </pre>
        </details>
      </main>
    );
  }
  if (!data) redirect("/");

  return <AdminDashboard data={data} />;
}
