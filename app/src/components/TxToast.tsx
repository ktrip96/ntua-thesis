import { ArrowUpRight } from "@phosphor-icons/react";
import { toast } from "sonner";
import { EXPLORER_NAME, explorerUrl } from "@/lib/explorer";

interface TxToastOptions {
  description?: string;
  digest?: string;
}

function ExplorerRow({ digest }: { digest: string }) {
  return (
    <a
      href={explorerUrl("tx", digest)}
      target="_blank"
      rel="noreferrer"
      className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-semibold text-link transition-colors duration-300 ease-out-soft hover:text-blueberry-700"
    >
      View on {EXPLORER_NAME}
      <ArrowUpRight className="size-3" weight="bold" />
    </a>
  );
}

export function useTxToast() {
  const success = (title: string, { description, digest }: TxToastOptions = {}) =>
    toast.success(title, {
      description: (
        <>
          {description && <span className="block">{description}</span>}
          {digest && <ExplorerRow digest={digest} />}
        </>
      ),
    });

  return { success };
}
