import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Mail } from "lucide-react";

import { LegalSection } from "@/components/LegalDoc";
import { LegalLink } from "@/components/LegalLink";
import { PRIVACY_POLICY_URL } from "@/lib/legal-links";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/support")({
  head: () => ({
    meta: [
      { title: "InstaQuote Support — Help & Common Questions" },
      { name: "description", content: "Help, common questions, and direct support for contractors and trade workers using InstaQuote." },
      { property: "og:title", content: "InstaQuote Support — Help & Common Questions" },
      { property: "og:description", content: "Help, common questions, and direct support for contractors and trade workers using InstaQuote." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SupportPage,
});

function SupportPage() {
  return (
    <div className="app-safe-actions min-h-screen bg-cream text-ink">
      <header className="app-safe-header sticky top-0 z-10 border-b border-line bg-cream/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[42rem] items-center gap-3 px-4 py-3">
          <Button asChild variant="secondary" className="min-h-11 shrink-0 rounded-xl bg-card px-3 font-semibold ring-1 ring-line hover:bg-sand active:translate-y-0.5">
            <Link to="/"><ArrowLeft aria-hidden="true" />Back to app</Link>
          </Button>
          <span className="label-mono ml-auto truncate tracking-[0.22em]">InstaQuote</span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[42rem] px-4 pb-16 pt-7">
        <h1 className="text-3xl font-bold">InstaQuote Support</h1>
        <p className="mt-4 text-sm leading-relaxed text-inksoft">
          Help, common questions, and direct support for contractors and trade workers.
        </p>

        <div className="mt-9 space-y-8">
          <section aria-labelledby="direct-contact" className="rounded-lg border border-line bg-card p-5">
            <h2 id="direct-contact" className="text-base font-bold">Direct contact</h2>
            <a href="mailto:instaquotesupport@hkosolutions.ca" className="mt-3 flex min-h-11 items-center gap-2 text-sm font-semibold text-claydeep underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
              <Mail aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 break-words">instaquotesupport@hkosolutions.ca</span>
            </a>
            <p className="mt-3 text-sm leading-relaxed text-inksoft">
              We reply in writing within 1–2 business days. If you're asking about an existing account, quote, or deletion request, please include the email address on your account.
            </p>
          </section>

          <LegalSection id="common-questions" heading="Frequently asked questions">
            <Accordion type="multiple" className="w-full">
              <AccordionItem value="dictate">
                <AccordionTrigger className="min-h-11 gap-3 font-semibold">How do I dictate notes and generate a quote?</AccordionTrigger>
                <AccordionContent className="leading-relaxed text-inksoft">
                  Tap the record button and speak your job notes, or type directly into the Notes box. Then tap Generate Line-Item Quote to create itemized rows with quantities and rates. Review the details and adjust anything you need before sending the quote.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="business">
                <AccordionTrigger className="min-h-11 gap-3 font-semibold">How do I update my business details, logo, tax rate, or currency?</AccordionTrigger>
                <AccordionContent className="leading-relaxed text-inksoft">
                  Open Business Information / Business Settings to update your company details and logo, default tax rate, payment terms, and currency. Save your settings to use those defaults for all new quotes.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="send">
                <AccordionTrigger className="min-h-11 gap-3 font-semibold">How do I save, preview, or send a quote to a client?</AccordionTrigger>
                <AccordionContent className="leading-relaxed text-inksoft">
                  Use Save Quote to keep your quote in Saved Quotes. Tap View PDF for a printable quote, Email PDF to send a formatted quote email directly to your client, or Text / Share to copy the summary or open your SMS app. You can edit the message before sending it.
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="account">
                <AccordionTrigger className="min-h-11 gap-3 font-semibold">How do I manage or cancel my subscription, or delete my account?</AccordionTrigger>
                <AccordionContent className="space-y-3 leading-relaxed text-inksoft">
                  <p>Manage or cancel your Apple App Store subscription on your iPhone in Settings → Apple Account → Subscriptions, then select InstaQuote.</p>
                  <p>For account closure or data deletion, email <a href="mailto:instaquotesupport@hkosolutions.ca" className="break-words text-claydeep">instaquotesupport@hkosolutions.ca</a> anytime. Include the email address on your account so we can find the right record. Closing your account does not cancel your Apple subscription; manage that separately in your iPhone Settings.</p>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </LegalSection>
        </div>

        <footer className="mt-12 border-t border-line pt-6">
          <nav aria-label="Support page links" className="flex flex-wrap gap-3">
            <Button asChild variant="secondary" className="min-h-11 rounded-xl bg-card px-4 font-semibold ring-1 ring-line hover:bg-sand active:translate-y-0.5">
              <LegalLink href={PRIVACY_POLICY_URL}>Privacy Policy</LegalLink>
            </Button>
            <Button asChild variant="link" className="min-h-11 px-4 font-semibold text-ink underline">
              <Link to="/">Back to app</Link>
            </Button>
          </nav>
          <p className="mt-4 text-xs leading-relaxed text-inksoft">InstaQuote — the voice-to-quote app for contractors and trade workers.</p>
        </footer>
      </main>
    </div>
  );
}