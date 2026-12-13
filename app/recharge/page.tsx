"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, ArrowLeft, Check, Copy, FileImage, LoaderCircle } from "lucide-react";
import { getMiningTierProgressAction } from "@/app/mining/actions";
import { purchasePackageWithBalanceAction } from "@/app/packages/actions";
import { ACCOUNT_UPDATED_EVENT } from "@/lib/supabase/account-events";
import { PACKAGE_BONUS_RULES } from "@/lib/reward-rules";
import {
  MINING_PROGRESS_TIERS,
  type MiningTierProgress,
} from "@/lib/supabase/tier-logic";

const packages = [
  { id: "55555555-5555-4555-8555-555555555555", amount: 50 },
  { id: "11111111-1111-4111-8111-111111111111", amount: 100 },
  { id: "22222222-2222-4222-8222-222222222222", amount: 200 },
  { id: "33333333-3333-4333-8333-333333333333", amount: 300 },
  { id: "44444444-4444-4444-8444-444444444444", amount: 500 },
];

type Chain = "TRON" | "BSC";

export default function RechargePage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [chain, setChain] = useState<Chain>("TRON");
  const [amount, setAmount] = useState("100");
  const [submittedAmount, setSubmittedAmount] = useState("100");
  const [txHash, setTxHash] = useState("");
  const [proofName, setProofName] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [packageIntent, setPackageIntent] = useState(false);
  const [tierProgress, setTierProgress] = useState<MiningTierProgress | null>(null);
  const [balanceCheckError, setBalanceCheckError] = useState("");
  const [purchaseComplete, setPurchaseComplete] = useState(false);
  const [walletAddresses, setWalletAddresses] = useState<{ TRON: string; BSC: string }>({ TRON: "", BSC: "" });
  const [walletConfigError, setWalletConfigError] = useState("");
  const purchaseRequestId = useRef<string | null>(null);
  const wallet = walletAddresses[chain];
  const selectedPackage = packages.find((item) => item.amount === Number(amount));
  const selectedMiningTier = selectedPackage
    ? [...MINING_PROGRESS_TIERS].reverse().find((tier) => selectedPackage.amount >= tier.depositRequirement)
    : undefined;
  const selectedBonuses = selectedPackage
    ? PACKAGE_BONUS_RULES.find((rule) => rule.packageAmount === selectedPackage.amount)
    : undefined;
  const packageBalanceCovers = Boolean(
    packageIntent
    && selectedPackage
    && tierProgress
    && tierProgress.availableBalance >= selectedPackage.amount,
  );
  const showBalanceActivation = Boolean(
    packageIntent && selectedPackage && (packageBalanceCovers || purchaseComplete),
  );
  const checkingPackageBalance = Boolean(
    packageIntent && selectedPackage && !tierProgress && !balanceCheckError && !purchaseComplete,
  );

  useEffect(() => {
    const packageId = new URLSearchParams(window.location.search).get("package");
    const selected = packages.find((item) => item.id === packageId);
    if (selected) {
      setAmount(String(selected.amount));
      setPackageIntent(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadWalletAddresses = async () => {
      try {
        const response = await fetch("/api/recharge-config", { cache: "no-store" });
        if (!response.ok) throw new Error(`Wallet configuration request failed (${response.status}).`);
        const result: unknown = await response.json();
        if (
          typeof result !== "object"
          || result === null
          || !("tronUsdtAddress" in result)
          || typeof result.tronUsdtAddress !== "string"
          || !("bscUsdtAddress" in result)
          || typeof result.bscUsdtAddress !== "string"
        ) {
          throw new Error("Wallet configuration response was invalid.");
        }
        if (active) {
          setWalletAddresses({ TRON: result.tronUsdtAddress, BSC: result.bscUsdtAddress });
          setWalletConfigError("");
        }
      } catch (error) {
        console.error("Could not load deposit wallet addresses:", error);
        if (active) setWalletConfigError("Could not load deposit wallet addresses. Please refresh and try again.");
      }
    };

    void loadWalletAddresses();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSubmittedAmount(amount);
  }, [amount]);

  useEffect(() => {
    if (!packageIntent) return;
    let active = true;
    let requestNumber = 0;
    const refreshPackageBalance = async () => {
      const request = ++requestNumber;
      setBalanceCheckError("");
      try {
        const result = await getMiningTierProgressAction();
        if (!active || request !== requestNumber) return;
        if (!result.ok) {
          setBalanceCheckError(result.error);
          return;
        }
        setTierProgress(result.data);
      } catch (error) {
        console.error("Could not check package balance:", error);
        if (active && request === requestNumber) {
          setBalanceCheckError("Could not check your available balance. Please refresh and try again.");
        }
      }
    };

    void refreshPackageBalance();
    window.addEventListener(ACCOUNT_UPDATED_EVENT, refreshPackageBalance);

    return () => {
      active = false;
      window.removeEventListener(ACCOUNT_UPDATED_EVENT, refreshPackageBalance);
    };
  }, [packageIntent]);

  async function copyWallet() {
    setMessage("");
    setIsError(false);
    if (!wallet) {
      setMessage("The deposit wallet has not been configured for this network.");
      setIsError(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      console.error("Could not copy deposit wallet:", error);
      setMessage("Could not copy the wallet address. Please select and copy it manually.");
      setIsError(true);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setIsError(false);
    if (!selectedPackage) {
      setMessage("Choose one of the available package amounts: $50, $100, $200, $300, or $500 USDT.");
      setIsError(true);
      return;
    }
    if (!wallet) {
      setMessage("The deposit wallet has not been configured for this network. Please contact support.");
      setIsError(true);
      return;
    }

    setBusy(true);
    try {
      const formData = new FormData();
      formData.set("chain", chain);
      formData.set("packageId", selectedPackage.id);
      formData.set("txid", txHash.trim());
      formData.set("submittedAmount", submittedAmount);
      if (proofFile) formData.set("receipt", proofFile);
      const response = await fetch("/api/verify-deposit", {
        method: "POST",
        body: formData,
      });
      const result: { error?: string; message?: string; status?: string } = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Deposit verification failed.");
      setMessage(result.message ?? "Deposit verified and package activated.");
      setTxHash("");
      setProofName("");
      setProofFile(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Deposit verification failed.");
      setIsError(true);
    } finally {
      setBusy(false);
    }
  }

  async function activateWithBalance() {
    if (purchaseBusy || !selectedPackage) return;
    purchaseRequestId.current ??= crypto.randomUUID();
    const requestId = purchaseRequestId.current;
    const availableBalanceBeforePurchase = tierProgress?.availableBalance;
    setMessage("");
    setIsError(false);
    setPurchaseBusy(true);
    try {
      const result = await purchasePackageWithBalanceAction(selectedPackage.id, requestId);
      if (!result.ok) {
        setMessage(result.error);
        setIsError(true);
        return;
      }

      setTierProgress((current) => current ? {
        ...current,
        availableBalance: result.balanceAfter,
        balanceFundedPackageBalance: current.balanceFundedPackageBalance + result.amount,
      } : current);
      purchaseRequestId.current = null;
      setPurchaseComplete(true);
      setMessage(
        availableBalanceBeforePurchase === undefined
          ? `Package payment of $${result.amount.toFixed(2)} was consumed. Available balance after purchase: $${result.balanceAfter.toFixed(2)}. Mining does not start automatically.`
          : `Package payment of $${result.amount.toFixed(2)} deducted: available balance $${availableBalanceBeforePurchase.toFixed(2)} → $${result.balanceAfter.toFixed(2)}. Package payment is consumed and non-refundable. Mining does not start automatically.`,
      );
    } catch (error) {
      console.error("Could not activate package with available balance:", error);
      setMessage("Could not complete package activation. Refresh and try again.");
      setIsError(true);
    } finally {
      setPurchaseBusy(false);
    }
  }

  return (
    <div className="mx-auto min-h-[calc(100vh-2.5rem)] max-w-lg bg-[#15171d] text-white md:min-h-0 md:max-w-2xl md:rounded-2xl md:border md:border-white/10">
      <header className="flex h-14 items-center justify-between border-b border-[#a3ff12]/70 px-4">
        <Link
          href="/"
          aria-label="Back to dashboard"
          onClick={(event) => {
            if (step === 2) {
              event.preventDefault();
              setStep(1);
            }
          }}
          className="rounded-md p-1 text-white/80 hover:text-[#a3ff12]"
        >
          <ArrowLeft size={21} />
        </Link>
        <h1 className="text-base font-medium">Recharge</h1>
        <span className="w-7" aria-hidden="true" />
      </header>

      <div className="px-4 pb-8 pt-5 sm:px-6">
        {!showBalanceActivation && !checkingPackageBalance && (
          <ol aria-label="Recharge steps" className="mb-6 grid grid-cols-2 gap-2">
            {[1, 2].map((number) => (
              <li
                key={number}
                aria-current={step === number ? "step" : undefined}
                className={`rounded-lg border px-3 py-2 text-center text-xs font-medium ${
                  step === number ? "border-[#a3ff12]/50 bg-[#a3ff12]/[0.08] text-[#c8ff80]" : "border-white/10 text-white/40"
                }`}
              >
                <span className="mr-1.5">{number === 1 ? "01" : "02"}</span>
                {number === 1 ? "Amount" : "Payment & proof"}
              </li>
            ))}
          </ol>
        )}

        {step === 1 || showBalanceActivation || checkingPackageBalance ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setMessage("");
              setIsError(false);
              if (!selectedPackage) {
                setMessage("Choose one of the available package amounts: $50, $100, $200, $300, or $500 USDT.");
                setIsError(true);
                return;
              }
              setStep(2);
            }}
          >
            {checkingPackageBalance ? (
              <section className="rounded-xl border border-white/10 bg-[#202228] p-4" aria-live="polite">
                <p className="text-sm text-white/55">Checking your available balance...</p>
              </section>
            ) : showBalanceActivation && selectedPackage ? (
              <section className="rounded-xl border border-white/10 bg-[#202228] p-4" aria-live="polite">
                {purchaseComplete ? (
                  <>
                    <p className="text-sm font-medium text-[#c8ff80]">Package activated successfully.</p>
                    <p className="mt-1 text-xs text-white/55">
                      Available balance: ${tierProgress?.availableBalance.toFixed(2) ?? "—"}
                    </p>
                    <p className="mt-1 text-xs text-white/55">
                      Package payment consumed: ${selectedPackage.amount.toFixed(2)} · non-refundable and not withdrawable
                    </p>
                    <Link href="/packages" className="mt-4 block text-center text-xs text-white/60 underline underline-offset-4">
                      Back to packages
                    </Link>
                  </>
                ) : tierProgress ? (
                  <>
                    <p className="text-sm font-medium text-[#c8ff80]">
                      Your available balance covers this package.
                    </p>
                    <p className="mt-1 text-xs text-white/55">
                      Balance: ${tierProgress.availableBalance.toFixed(2)} · Package: ${selectedPackage.amount.toFixed(2)}
                    </p>
                    <p className="mt-3 text-sm text-white/75">
                      {tierProgress.currentTier
                        ? `Current mining estimate: $${tierProgress.currentTier.dailyReward.toFixed(2)} per day (${tierProgress.currentTier.name}).`
                        : `Estimated mining reward after activation: $${(selectedMiningTier?.dailyReward ?? 0.6).toFixed(2)} per day.`}
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-white/45">
                      Mining must be started manually. Rewards depend on your qualifying funds and active session. Package activation and eligible direct-referrer bonuses are included.
                    </p>
                    <p className="mt-2 text-[11px] leading-4 text-amber-100/70">
                      Activating deducts ${selectedPackage.amount.toFixed(2)} from available balance. The package payment is consumed, non-refundable, and not withdrawable; only eligible mining and bonus earnings are credited to available balance.
                    </p>
                    <button
                      type="button"
                      onClick={() => void activateWithBalance()}
                      disabled={purchaseBusy}
                      className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#a3ff12] px-4 text-sm font-semibold text-[#10140b] transition hover:bg-[#bcff58] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {purchaseBusy && <LoaderCircle size={17} className="animate-spin" />}
                      {purchaseBusy ? "Activating..." : "Activate now"}
                    </button>
                  </>
                ) : null}
                {message && (
                  <p
                    role={isError ? "alert" : "status"}
                    className={`mt-3 rounded-lg px-3 py-2 text-sm ${isError ? "bg-red-400/10 text-red-300" : "bg-[#a3ff12]/10 text-[#c8ff80]"}`}
                  >
                    {message}
                  </p>
                )}
              </section>
            ) : (
              <>
                {packageIntent && selectedPackage && balanceCheckError && (
                  <p role="alert" className="mb-4 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200">
                    {balanceCheckError} You can continue with the normal crypto recharge below.
                  </p>
                )}
                {packageIntent && selectedPackage && tierProgress && !packageBalanceCovers && (
                  <p role="status" className="mb-4 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-100">
                    You need to recharge first. Available balance: ${tierProgress.availableBalance.toFixed(2)}; this package costs ${selectedPackage.amount.toFixed(2)}.
                  </p>
                )}
                <label htmlFor="chain" className="block text-sm text-white/80">Select Channel</label>
                <select
                  id="chain"
                  value={chain}
                  onChange={(event) => setChain(event.target.value as Chain)}
                  className="mt-3 h-12 w-full rounded-xl border border-white/20 bg-[#202228] px-4 text-sm text-white outline-none transition focus:border-[#a3ff12]/70"
                >
                  <option value="TRON">USDT TRC20</option>
                  <option value="BSC">USDT BEP20</option>
                </select>
                {walletConfigError && (
                  <p role="alert" className="mt-2 text-xs text-red-300">{walletConfigError}</p>
                )}

                <label htmlFor="amount" className="mt-5 block text-sm text-white/80">Package Amount</label>
                <div className="mt-3 flex h-12 items-center rounded-xl border border-white/20 bg-[#202228] px-4 transition focus-within:border-[#a3ff12]/70">
                  <span className="mr-1 text-sm text-white/45">$</span>
                  <input
                    id="amount"
                    type="number"
                    min="50"
                    max="500"
                    step="50"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder="Enter recharge amount"
                    className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
                  />
                  <span className="ml-2 text-sm text-white/45">USDT</span>
                  <button
                    type="button"
                    onClick={() => setAmount("500")}
                    className="ml-4 text-sm font-medium text-[#a3ff12] hover:text-[#c5ff76]"
                  >
                    All
                  </button>
                </div>
                <p className="mt-2 text-xs leading-5 text-white/45">
                  Minimum recharge amount: <span className="text-white/70">$50 USDT</span>. Available package amounts:{" "}
                  <span className="text-white/70">$50, $100, $200, $300, or $500 USDT</span>.
                </p>
                <p className="mt-2 text-xs leading-5 text-white/45">
                  This is a one-time package payment, not a general wallet top-up. After activation it is consumed, non-refundable, and not withdrawable. Only eligible bonus and mining rewards are credited to your available balance.
                </p>
                {message && (
                  <p
                    role={isError ? "alert" : "status"}
                    className={`mt-3 rounded-lg px-3 py-2 text-sm ${isError ? "bg-red-400/10 text-red-300" : "bg-[#a3ff12]/10 text-[#c8ff80]"}`}
                  >
                    {message}
                  </p>
                )}
                <button
                  type="submit"
                  className="mt-6 flex h-12 w-full items-center justify-center rounded-full bg-[#a3ff12] px-4 font-semibold text-[#10140b] transition hover:bg-[#bcff58]"
                >
                  Continue
                </button>
              </>
            )}
          </form>
        ) : (
          <form onSubmit={submit}>
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#202228] p-4">
              <div>
                <p className="text-xs text-white/45">Step 1 · Send payment to this admin wallet</p>
                <p className="mt-1 text-sm font-medium text-white">{chain === "TRON" ? "TRC20 Wallet Address" : "BEP20 Wallet Address"}</p>
                <div className="mt-2 flex items-stretch gap-2">
                  <input
                    aria-label="Admin receiving wallet address"
                    readOnly
                    value={wallet}
                    placeholder="Deposit address is not configured"
                    className="h-11 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#15171d] px-3 text-xs text-white/75 outline-none placeholder:text-amber-200/70"
                  />
                  <button
                    type="button"
                    onClick={copyWallet}
                    disabled={!wallet}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-3 text-xs text-[#a3ff12] transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-3 text-sm">
                <span className="text-white/50">Step 2 · Method</span>
                <span className="font-medium text-white">USDT {chain === "TRON" ? "TRC20" : "BEP20"}</span>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-3 text-sm">
                <span className="text-white/50">Step 3 · Amount</span>
                <span className="font-semibold text-[#a3ff12]">${amount} USDT</span>
              </div>
              <div className="border-t border-white/10 pt-3 text-xs leading-5 text-white/60">
                <p>
                  A confirmed payment activates this package. Package principal is separate from
                  available wallet balance, and daily mining does not start automatically.
                </p>
                <p className="mt-1 text-[#c8ff80]">
                  {selectedBonuses
                    ? `Bonuses after activation: +$${selectedBonuses.activationBonus} account • +$${selectedBonuses.referrerBonus} direct referrer`
                    : "No package or referrer bonus"}
                </p>
                <p className="mt-1">Start a daily mining session separately from the Mining page.</p>
              </div>
            </div>

            <label htmlFor="proof" className="mt-5 block text-sm text-white/80">Payment receipt screenshot <span className="text-white/40">(optional)</span></label>
            <label htmlFor="proof" className="mt-3 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-white/20 bg-[#202228]/60 px-4 py-3 transition hover:border-[#a3ff12]/40">
              <FileImage size={18} className="shrink-0 text-[#a3ff12]" />
              <span className="min-w-0 flex-1 truncate text-xs text-white/60">{proofName || "Choose an image (PNG, JPG, WEBP)"}</span>
              <span className="text-xs text-[#a3ff12]">Browse</span>
              <input
                id="proof"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  setProofFile(file);
                  setProofName(file?.name ?? "");
                }}
              />
            </label>
            <p className="mt-1.5 text-[11px] leading-4 text-white/40">
              Optional. For exchange reference IDs, this image is stored privately for admin review. On-chain transfers are checked directly on the selected network.
            </p>

            <label htmlFor="submittedAmount" className="mt-5 block text-sm text-white/80">Actual USDT amount sent</label>
            <div className="mt-3 flex h-12 items-center rounded-xl border border-white/20 bg-[#202228] px-4 transition focus-within:border-[#a3ff12]/70">
              <span className="mr-1 text-sm text-white/45">$</span>
              <input
                id="submittedAmount"
                type="number"
                min="0.000001"
                step="0.000001"
                inputMode="decimal"
                required
                value={submittedAmount}
                onChange={(event) => setSubmittedAmount(event.target.value)}
                placeholder="Enter the actual amount sent"
                className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
              />
              <span className="ml-2 text-sm text-white/45">USDT</span>
            </div>
            <p className="mt-2 text-xs leading-5 text-white/45">
              Enter the exact amount you sent. This may be lower than the selected package amount.
            </p>

            <label htmlFor="txHash" className="mt-5 block text-sm text-white/80">Transaction hash / Exchange reference ID</label>
            <input
              id="txHash"
              required
              autoComplete="off"
              minLength={6}
              maxLength={64}
              pattern="[A-Za-z0-9_-]{6,64}"
              value={txHash}
              onChange={(event) => setTxHash(event.target.value)}
              placeholder="On-chain hash or exchange reference"
              className="mt-3 h-12 w-full rounded-xl border border-white/20 bg-[#202228] px-4 font-mono text-xs text-white outline-none transition placeholder:font-sans placeholder:text-white/40 focus:border-[#a3ff12]/70"
            />
            <p className="mt-2 text-xs leading-5 text-white/45">
              BSC on-chain hashes start with 0x and contain 64 hex characters. Other valid reference IDs are sent for admin approval; they never credit automatically.
            </p>
            {message && (
              <p role={isError ? "alert" : "status"} className={`mt-3 rounded-lg px-3 py-2 text-sm ${isError ? "bg-red-400/10 text-red-300" : "bg-[#a3ff12]/10 text-[#c8ff80]"}`}>
                {message}
              </p>
            )}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMessage("");
                  setIsError(false);
                  setStep(1);
                }}
                className="h-12 rounded-full border border-white/15 px-4 text-sm text-white/70 transition hover:bg-white/5 disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy || !wallet}
                className="flex h-12 items-center justify-center gap-2 rounded-full bg-[#a3ff12] px-4 text-sm font-semibold text-[#10140b] transition hover:bg-[#bcff58] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {busy && <LoaderCircle size={18} className="animate-spin" />}
                {busy ? "Verifying..." : "Confirm"}
              </button>
            </div>
          </form>
        )}

        {!showBalanceActivation && !checkingPackageBalance && (
          <section className="mt-6" aria-labelledby="reminder-heading">
            <h2 id="reminder-heading" className="flex items-center gap-2 text-sm font-medium text-white/90">
              <AlertCircle size={17} className="fill-white text-[#15171d]" />
              Warm reminder
            </h2>
            <ul className="mt-3 space-y-1.5 text-sm leading-[1.55] text-white/75">
              <li>Send USDT only on the selected network. Transfers on the wrong network may be lost.</li>
              <li>Only supported package amounts ($50, $100, $200, $300, or $500 USDT) can be activated; this is not an unrestricted wallet top-up.</li>
              <li>On-chain hashes are checked after network confirmations. Exchange references require admin approval before any package is activated.</li>
              <li>Double-check the receiving address before sending. Blockchain transfers cannot be reversed.</li>
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
