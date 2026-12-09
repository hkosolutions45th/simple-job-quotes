import type { ComponentProps } from "react";
import { toast } from "sonner";
import { openNativeLegalLink, shouldOpenLegalLinkNatively } from "@/lib/legal-links";

export function LegalLink({ href, children, ...props }: Omit<ComponentProps<"a">, "onClick" | "href"> & { href: string }) {
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        if (!shouldOpenLegalLinkNatively()) return;
        event.preventDefault();
        void openNativeLegalLink(href).catch(() => {
          toast.error("Couldn't open this document. Please try again.");
        });
      }}
    >
      {children}
    </a>
  );
}