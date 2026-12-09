import { WithdrawalForm } from "@/app/withdraw/withdrawal-form";

export default function WithdrawPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-[#a3ff12]">PAYOUTS</p>
      <h1 className="mt-2 text-3xl font-semibold">Withdraw</h1>
      <p className="mt-2 text-sm text-white/55">Manage payout requests from your available balance.</p>
      <WithdrawalForm />
    </div>
  );
}
