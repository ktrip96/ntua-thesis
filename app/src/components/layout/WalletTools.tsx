import { Drop } from "@phosphor-icons/react";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import { Button } from "@/components/ui/button";
import { useSuiBalance } from "@/hooks/useSuiBalance";
import { formatSui } from "@/lib/bidFields";

export function WalletTools() {
  const account = useCurrentAccount();
  const { data: balance, isLoading } = useSuiBalance(account?.address);

  if (!account) return null;

  const label = isLoading || balance === undefined ? "…" : `${formatSui(balance)} SUI`;
  const isEmpty = balance === 0n;

  return (
    <div className="flex items-center gap-2">
      <span
        className="hidden h-9 items-center rounded-full border border-border bg-white px-3.5 font-mono text-xs text-fg-muted tabular-nums sm:inline-flex"
        title="Balance on testnet"
        aria-live="polite"
      >
        {label}
      </span>
      <Button
        asChild
        variant={isEmpty ? "primary" : "outline"}
        size="sm"
        className="h-9 w-9 px-0 sm:w-auto sm:px-3.5"
      >
        {/* The testnet faucet serves requests from its own page only, so the button opens it. */}
        <a
          href={`https://faucet.sui.io/?address=${account.address}`}
          target="_blank"
          rel="noreferrer"
          title="Get test SUI from the testnet faucet"
        >
          <Drop weight="bold" />
          <span className="hidden sm:inline">Faucet</span>
        </a>
      </Button>
    </div>
  );
}
