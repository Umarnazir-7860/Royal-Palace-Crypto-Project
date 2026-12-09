import { MiningPanel } from "@/app/mining/mining-panel";

export default function MiningPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-[#a3ff12]">YIELD ENGINE</p>
      <h1 className="mt-2 text-3xl font-semibold">Mining</h1>
      <p className="mt-2 text-sm text-white/55">Start a daily mining session and earn your reward gradually over 24 hours.</p>
      <MiningPanel />
    </div>
  );
}
