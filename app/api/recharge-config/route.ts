import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      tronUsdtAddress: getEnvironmentValue("NEXT_PUBLIC_TRON_USDT_ADDRESS"),
      bscUsdtAddress: getEnvironmentValue("NEXT_PUBLIC_BSC_USDT_ADDRESS"),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function getEnvironmentValue(name: string): string {
  return process.env[name]?.trim() ?? "";
}
