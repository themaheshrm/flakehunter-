import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function CopyButton({
  value,
  label,
  toastLabel,
  ...props
}: { value: string; label?: string; toastLabel?: string } & Omit<ButtonProps, "value">) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size={label ? "sm" : "icon-sm"}
      variant="ghost"
      aria-label={label ?? "Copy"}
      {...props}
      onClick={async () => {
        const ok = await copyText(value);
        if (ok) {
          setDone(true);
          toast.success(toastLabel ?? "Copied to clipboard");
          setTimeout(() => setDone(false), 1500);
        } else toast.error("Copy failed");
      }}
    >
      {done ? <Check className="text-ok" /> : <Copy />}
      {label}
    </Button>
  );
}
