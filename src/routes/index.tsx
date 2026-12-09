import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { Copy, FileText, FolderOpen, Loader2, LogOut, Mail, MessageSquare, Mic, Plus, Save, Settings, Trash2, Undo2, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { duplicateQuoteRecord } from "@/lib/duplicate-quote";
import { directoryClientChanges, findDirectoryClient } from "@/lib/client-directory";
import { clearAllDeviceStorage, clearDeviceText, nextQuoteNumber, readDeviceJSON, readDeviceText, writeDeviceText } from "@/lib/device-storage";
import { Switch } from "@/components/ui/switch";
import { QuoteSheet } from "@/components/QuoteSheet";
import { QuoteNumericInput } from "@/components/QuoteNumericInput";
import { numericDraftValue } from "@/lib/numeric-input";
import { OnboardingFlow, TRADES } from "@/components/OnboardingFlow";
import { supabase } from "@/integrations/supabase/client";
import { AccountProfileSection } from "@/components/AccountProfileSection";
import { LegalLink } from "@/components/LegalLink";
import { PRIVACY_POLICY_URL } from "@/lib/legal-links";
import { useAuth } from "@/hooks/useAuth";
import { useAccountAccess } from "@/hooks/useAccountAccess";
import { DictationController, NativeDictationController, type DictationSession, type SpeechCapture } from "@/lib/dictation";
import { Capacitor } from "@capacitor/core";
import { deleteAccountRequest } from "@/lib/delete-account-request";
import { useServerFn } from "@tanstack/react-start";
import { requestQuoteItems } from "@/lib/generate-quote-request";
import { sendQuoteEmailRequest } from "@/lib/send-quote-email";
import { buildQuoteMailto, emailErrorMessage } from "@/lib/quote-email";
import { clearRevenueCatIdentity, initRevenueCat } from "@/lib/revenuecat";
import {
  cleanLineItemDescription,
  formatPostalCode,
  rateFromAmount,
  quoteValidityDays,
  parseValidityInput,
  generateLineItems,
  lineTotal,
  money,
  CURRENCIES,
  setActiveCurrency,
  newId,
  quoteMessage,
  subtotalOf,
  type Customer,
  type LineItem,
} from "@/lib/quote";
import { formatMoney } from "@/lib/quote";


export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "InstaQuote — Voice-to-Quote for Contractors" },
      {
        name: "description",
        content:
          "Dictate job notes on site and turn them into a priced, print-ready line-item quote you can text or email in seconds.",
      },
      { property: "og:title", content: "InstaQuote — Voice-to-Quote for Contractors" },
      {
        property: "og:description",
        content:
          "Dictate job notes on site and turn them into a priced, print-ready line-item quote you can text or email in seconds.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { settings?: number } =>
    Number(search["settings"]) === 1 ? { settings: 1 } : {},


  component: InstaQuote,
});



type BusinessProfile = {
  companyName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  province: string;
  postalCode: string;
  taxRate: number;
  defaultTerms: string;
  trade: string;
};

const PROFILE_KEY = "instaquote:businessProfile";
const EMPTY_PROFILE: BusinessProfile = {
  companyName: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  province: "",
  postalCode: "",
  taxRate: 13,
  defaultTerms: "",
  trade: "",
};

function InstaQuote() {
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const access = useAccountAccess(user?.id);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  // Configure RevenueCat once per app launch (native iOS only; no-op on web).
  useEffect(() => {
    void initRevenueCat().catch(() => { /* Access checks surface retry feedback. */ });
  }, []);
  const [businessProfile, setBusinessProfile] = useState<BusinessProfile>(EMPTY_PROFILE);
  const [deviceReady, setDeviceReady] = useState(false);
  const [introSeen, setIntroSeen] = useState(true);
  // Load the device-saved profile after hydration, then keep it in sync.
  useEffect(() => {
    try {
      const raw = readDeviceText(PROFILE_KEY);
      if (raw) {
        const value = JSON.parse(raw);
        const p = { ...EMPTY_PROFILE };
        for (const key of ["companyName", "phone", "email", "address", "city", "province", "postalCode", "defaultTerms", "trade"] as const) {
          if (typeof value?.[key] === "string") p[key] = value[key];
        }
        if (Number.isFinite(value?.taxRate) && value.taxRate >= 0) p.taxRate = value.taxRate;
        setBusinessProfile(p);
        setTaxRate(p.taxRate);
        if (p.defaultTerms) setCustomer((c) => ({ ...c, terms: p.defaultTerms }));
      }
    } catch {
      /* ignore corrupt storage */
    }
    // A trade picked during onboarding belongs in the business profile.
    const savedTrade = readDeviceText("instaquote:trade");
    if (savedTrade) setBusinessProfile((p) => (p.trade ? p : { ...p, trade: savedTrade }));
    setIntroSeen(readDeviceText("has_seen_onboarding") === "true");
    setDeviceReady(true);
  }, []);
  useEffect(() => {
    if (deviceReady) writeDeviceText(PROFILE_KEY, JSON.stringify(businessProfile));
  }, [businessProfile, deviceReady]);
  const business = businessProfile.companyName.trim() || "Your Business Name";
  const setBusiness = (name: string) => setBusinessProfile((p) => ({ ...p, companyName: name }));
  const businessContact = {
    phone: businessProfile.phone,
    email: businessProfile.email,
    address: businessProfile.address,
    city: businessProfile.city,
    province: businessProfile.province,
    postalCode: businessProfile.postalCode,
  };
  const [logo, setLogo] = useState<string | null>(null);
  const [quoteNo, setQuoteNo] = useState("IQ-1001");
  // Auto-incrementing quote numbers stored on this device.
  const takeNextQuoteNo = () => {
    const number = nextQuoteNumber(saved.map((row) => row.line_items?.quoteNo ?? ""));
    writeDeviceText("instaquote:currentQuoteNo", number);
    return number;
  };
  useEffect(() => {
    const current = readDeviceText("instaquote:currentQuoteNo");
    setQuoteNo(current || takeNextQuoteNo());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (deviceReady && quoteNo.trim()) writeDeviceText("instaquote:currentQuoteNo", quoteNo);
  }, [quoteNo, deviceReady]);

  // Saved clients directory (this device).
  type SavedClient = { id: string; name: string; email: string; phone: string; address: string; city: string; province?: string; postalCode: string };
  const [savedClients, setSavedClients] = useState<SavedClient[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [quoteOnlyClientEdits, setQuoteOnlyClientEdits] = useState(false);
  useEffect(() => {
    try {
      setSavedClients(readDeviceJSON<SavedClient[]>("instaquote:clients", [], (v): v is SavedClient[] =>
        Array.isArray(v) && v.every((c) => c && ["id", "name", "email", "phone", "address", "city", "postalCode"].every((key) => typeof c[key] === "string"))));
    } catch {
      /* ignore */
    }
  }, []);
  const storeClients = (next: SavedClient[]) => {
    setSavedClients(next);
    if (!writeDeviceText("instaquote:clients", JSON.stringify(next))) toast.warning("Device storage is unavailable", { description: "Your clients may not survive closing this app." });
  };
  const [notes, setNotes] = useState("");
  const [listening, setListening] = useState(false);
  // Source of truth: each item stores ONLY its fixed basePriceUSD. No converted price is ever stored.
  type BaseItem = { id: string; description: string; quantity: number; basePriceUSD: number };
  const [baseItems, setItems] = useState<BaseItem[]>([]);
  const [generating, setGenerating] = useState(false);
  const [taxEnabled, setTaxEnabled] = useState(true);
  const [taxRate, setTaxRate] = useState(13);
  const [customer, setCustomer] = useState<Customer>({
    name: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    province: "",
    postalCode: "",
    terms: "50% deposit required",
      validityDays: 30,
  });
  const clientMatch = findDirectoryClient(savedClients, selectedClientId, customer);
  const clientSaved = Boolean(clientMatch);
  const clientChanges = clientMatch
    ? directoryClientChanges(clientMatch, customer)
    : { contact: false, address: false };
  const clientModified = clientChanges.contact || clientChanges.address;
  const updateClient = async (target = clientMatch) => {
    if (!target || !customer.name.trim()) return;
    const updated: SavedClient = {
      ...target,
      name: customer.name.trim(),
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
      city: customer.city,
      province: customer.province ?? "",
      postalCode: customer.postalCode,
    };
    storeClients([...savedClients.filter((c) => c.id !== target.id), updated].sort((a, b) => a.name.localeCompare(b.name)));
    setSelectedClientId(target.id);
    setQuoteOnlyClientEdits(false);
    if (user) {
      const { error } = await supabase
        .from("saved_clients")
        .update({ name: updated.name, email: updated.email, phone: updated.phone, address: updated.address, city: updated.city, province: updated.province ?? "", postal_code: updated.postalCode })
        .eq("id", target.id)
        .eq("user_id", user.id);
      if (error) toast.warning("Updated on this device only", { description: "We'll sync it to your account next time you're online." });
    }
    toast.success(`${updated.name} updated in your clients`);
  };
  const revertClient = () => {
    if (!clientMatch) return;
    const saved = clientMatch;
    setQuoteOnlyClientEdits(false);
    setCustomer((prev) => ({
      ...prev,
      name: saved.name,
      email: saved.email,
      phone: saved.phone,
      address: saved.address,
      city: saved.city,
      province: saved.province ?? "",
      postalCode: saved.postalCode,
    }));
    toast.info("Changes discarded", { description: `${saved.name}'s saved details are back.` });
  };
  const insertClient = async (separateContact = false) => {
    if (!customer.name.trim()) return;
    let entry: SavedClient = {
      id: newId(),
      name: customer.name.trim(),
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
      city: customer.city,
      province: customer.province ?? "",
      postalCode: customer.postalCode,
    };
    if (user) {
      const { data, error } = await supabase
        .from("saved_clients")
        .insert({ user_id: user.id, name: entry.name, email: entry.email, phone: entry.phone, address: entry.address, city: entry.city, province: entry.province ?? "", postal_code: entry.postalCode })
        .select("id")
        .single();
      if (data) entry = { ...entry, id: data.id };
      else if (error) toast.warning("Saved on this device only", { description: "We'll sync it to your account next time you're online." });
    }
    storeClients([...savedClients, entry].sort((a, b) => a.name.localeCompare(b.name)));
    setSelectedClientId(entry.id);
    setQuoteOnlyClientEdits(false);
    toast.success(separateContact ? `${entry.name} saved as a separate contact` : `${entry.name} saved to your clients`);
  };
  const saveAsNewClient = async () => {
    await insertClient(true);
  };
  const keepClientChangesOnQuote = () => {
    if (!clientMatch) return;
    setQuoteOnlyClientEdits(true);
    toast.success("Changes stay on this quote only", {
      description: `${clientMatch.name}'s saved directory contact was not changed.`,
    });
  };
  const toggleSaveClient = async (on: boolean) => {
    if (on) {
      if (!customer.name.trim()) return;
      let existing = clientMatch;
      if (user && !existing) {
        const { data, error } = await supabase.from("saved_clients")
          .select("id, name, email, phone, address, city, province, postal_code")
          .eq("user_id", user.id);
        if (error) {
          toast.error("Couldn't check your directory. Please try again before saving this client.");
          return;
        }
        existing = findDirectoryClient((data ?? []).map((c) => ({ ...c, postalCode: c.postal_code })), selectedClientId, customer);
      }
      if (existing) {
        await updateClient(existing);
        return;
      }
      await insertClient();
    } else if (clientMatch) {
      storeClients(savedClients.filter((c) => c.id !== clientMatch.id));
      setSelectedClientId(null);
      if (user) await supabase.from("saved_clients").delete().eq("id", clientMatch.id).eq("user_id", user.id);
      toast.success(`${clientMatch.name} removed from your clients`);
    }
  };
  // Signed in: load clients from the account, and upload any device-only clients.
  useEffect(() => {
    if (!user || !deviceReady) return;
    let active = true;
    (async () => {
      const { data, error } = await supabase
        .from("saved_clients")
        .select("id, name, email, phone, address, city, province, postal_code")
        .eq("user_id", user.id);
      if (!active || error || !data) return;
      const cloud: SavedClient[] = data.map((r) => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, address: r.address, city: r.city, province: r.province, postalCode: formatPostalCode(r.postal_code) }));
      const local = readDeviceJSON<SavedClient[]>("instaquote:clients", [], (v): v is SavedClient[] => Array.isArray(v));
      const missing = local.filter((c) => c?.name && !findDirectoryClient(cloud, c.id, { name: c.name, email: c.email ?? "" }));
      if (missing.length) {
        const { data: added } = await supabase
          .from("saved_clients")
          .insert(missing.map((c) => ({ user_id: user.id, name: c.name, email: c.email ?? "", phone: c.phone ?? "", address: c.address ?? "", city: c.city ?? "", province: c.province ?? "", postal_code: c.postalCode ?? "" })))
          .select("id, name, email, phone, address, city, province, postal_code");
        added?.forEach((r) => cloud.push({ id: r.id, name: r.name, email: r.email, phone: r.phone, address: r.address, city: r.city, province: r.province, postalCode: formatPostalCode(r.postal_code) }));
      }
      if (!active) return;
      storeClients(cloud.sort((a, b) => a.name.localeCompare(b.name)));
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, deviceReady]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailNote, setEmailNote] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<any[]>([]);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const quoteIdRef = useRef<string | null>(null);
  quoteIdRef.current = quoteId;
  const defaultTerms = businessProfile.defaultTerms;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settings, setSettings] = useState({
    business_name: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    province: "",
    postal_code: "",
    tax_rate: "13",
    logo_url: "",
    default_terms: "",
    default_currency: "USD",
    trade: "",
  });
  const [currency, setCurrency] = useState("USD");
  const [defaultCurrency, setDefaultCurrency] = useState("USD");
  // money() everywhere in this render (incl. the quote preview) uses the quote's currency.
  setActiveCurrency(currency);
  const [converting, setConverting] = useState(false);
  // Current currency's exchange rate vs USD (1 = USD). Rates always derive from baseRate * rateFactor.
  const [rateFactor, setRateFactor] = useState(1);
  const rateFactorRef = useRef(1);
  const currencyRef = useRef(currency);
  currencyRef.current = currency;
  rateFactorRef.current = rateFactor;
  // Displayed items are derived on render: rate = baseRate (USD) × current exchange rate.
  const items = useMemo(
    () =>
      baseItems.map((i) => ({
        ...i,
        description: cleanLineItemDescription(i.description),
        // Display only: basePriceUSD × current currency rate (USD = 1.0 exactly).
        rate: currency === "USD" ? i.basePriceUSD : Math.round(i.basePriceUSD * rateFactor * 100) / 100,
      })),
    [baseItems, rateFactor, currency],
  );
  // Normalize legacy/active rows in state, not only at render and output boundaries.
  useEffect(() => {
    setItems((current) => {
      let changed = false;
      const cleaned = current.map((item) => {
        const description = cleanLineItemDescription(item.description);
        if (description === item.description) return item;
        changed = true;
        return { ...item, description };
      });
      return changed ? cleaned : current;
    });
  }, []);
  // Persist currency + rate so reloads/tab switches never desync the dropdown from the numbers.
  const currencyRestored = useRef(false);
  useEffect(() => {
    try {
      const raw = readDeviceText("instaquote:currency");
      if (raw) {
        const saved = JSON.parse(raw);
        if (CURRENCIES.some((c) => c.code === saved?.currency)) setCurrency(saved.currency);
        if (typeof saved?.rateFactor === "number" && saved.rateFactor > 0) setRateFactor(saved.rateFactor);
        currencyRestored.current = true;
      }
    } catch {}
  }, []);
  useEffect(() => {
    try {
      if (deviceReady) writeDeviceText("instaquote:currency", JSON.stringify({ currency, rateFactor }));
    } catch {}
  }, [currency, rateFactor, deviceReady]);
  const changeCurrency = async (next: string) => {
    if (next === currency) return;
    return applyCurrency(next);
  };
  const applyCurrency = async (next: string) => {
    if (next === "USD") {
      setRateFactor(1);
      setCurrency(next);
      return;
    }
    setConverting(true);
    try {
      const res = await fetch(`https://open.er-api.com/v6/latest/USD`);
      const json = await res.json();
      const rate = Number(json?.rates?.[next]);
      if (!res.ok || json?.result !== "success" || !(rate > 0)) throw new Error("No rate");
      setRateFactor(rate);
      setCurrency(next);
      toast.success(`Converted to ${next}`, {
        description: `1 USD = ${rate.toFixed(4)} ${next} (live rate)`,
      });
    } catch {
      toast.error("Couldn't get live exchange rates", {
        description: "Currency not changed. Check your connection and try again.",
      });
    } finally {
      setConverting(false);
    }
  };

  const [cacheOwner, setCacheOwner] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [dupConfirm, setDupConfirm] = useState<any | null>(null);
  useEffect(() => {
    if (!user) { setCacheOwner(null); return; }
    setSaved(readDeviceJSON<any[]>(`instaquote:savedQuotes:${user.id}`, [], (v): v is any[] =>
      Array.isArray(v) && v.every((row) => row && typeof row.id === "string" && row.user_id === user.id)));
    setCacheOwner(user.id);
  }, [user?.id]);
  useEffect(() => {
    if (user && cacheOwner === user.id) writeDeviceText(`instaquote:savedQuotes:${user.id}`, JSON.stringify(saved));
  }, [saved, user?.id, cacheOwner]);
  useEffect(() => {
    const stored = readDeviceJSON<{ logo: string | null; currency: string }>("instaquote:businessExtras", { logo: null, currency: "USD" },
      (v): v is { logo: string | null; currency: string } => Boolean(v && typeof v === "object" && "currency" in v && CURRENCIES.some((c) => c.code === v.currency) && "logo" in v && (v.logo === null || typeof v.logo === "string")));
    setLogo(stored.logo);
    setDefaultCurrency(stored.currency);
  }, []);
  useEffect(() => {
    if (deviceReady) writeDeviceText("instaquote:businessExtras", JSON.stringify({ logo, currency: defaultCurrency }));
  }, [logo, defaultCurrency, deviceReady]);
  const navigate = useNavigate();


  const dictationRef = useRef<DictationSession | null>(null);
  const notesRef = useRef(notes);
  notesRef.current = notes;

  const subtotal = useMemo(() => subtotalOf(items), [items]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const tax = taxEnabled ? (subtotal * taxRate) / 100 : 0;
  const total = subtotal + tax;

  const [micDenied, setMicDenied] = useState(false);

  useEffect(() => {
    const callbacks = {
      getNotes: () => notesRef.current,
      onNotes: (value: string) => { notesRef.current = value; setNotes(value); },
      onListening: setListening,
      onError: (error: string) => {
        if (["not-allowed", "service-not-allowed", "NotAllowedError", "NotFoundError"].includes(error)) { setMicDenied(true); return; }
        if (error === "unsupported") {
          toast.error("Dictation isn't supported in this browser", { description: "Type your notes below instead — everything else works the same." });
          return;
        }
        // The native message is the only way to tell a stale audio session from an
        // unregistered plugin, and neither is visible without a Mac attached.
        console.warn("Dictation failed", error);
        toast.error("Couldn't hear you", { description: `Tap the mic to try again. (${error})` });
      },
    };
    const controller: DictationSession = Capacitor.isNativePlatform()
      ? new NativeDictationController({
          ...callbacks,
          load: () => import("@capacitor-community/speech-recognition"),
        })
      : new DictationController({
          ...callbacks,
          create: () => {
            const speechWindow = window as typeof window & { SpeechRecognition?: new () => SpeechCapture; webkitSpeechRecognition?: new () => SpeechCapture };
            const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
            return Recognition ? new Recognition() : null;
          },
          permission: async () => {
            if (!navigator.mediaDevices?.getUserMedia) return;
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach((track) => track.stop());
          },
        });
    dictationRef.current = controller;
    let active = true;
    let removeAppListener: (() => void) | undefined;
    const foreground = () => { controller.foreground(); setMicDenied(false); };
    const background = () => {
      if (document.visibilityState === "visible") foreground();
      else controller.reset();
    };
    document.addEventListener("visibilitychange", background);
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/app").then(({ App }) => App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) foreground();
        else controller.reset();
      })).then((handle) => {
        if (active) removeAppListener = () => { void handle.remove(); };
        else void handle.remove();
      }).catch(() => { /* Browser visibility handling remains available. */ });
    }
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", background);
      removeAppListener?.();
      controller.reset();
      dictationRef.current = null;
    };
  }, []);

  const toggleDictation = useCallback(() => {
    const controller = dictationRef.current;
    if (!controller) return;
    if (controller.active) controller.stop();
    else { setMicDenied(false); void controller.start(); }
  }, []);

  const generate = async () => {
    if (!notes.trim()) {
      toast.error("Add some job notes first");
      return;
    }
    setGenerating(true);
    try {
      const { items: aiItems, client } = await requestQuoteItems(notes);
      if (client && (client.name || client.email || client.phone || client.address || client.city || client.province || client.postalCode)) {
        setCustomer((c) => ({
          ...c,
          name: client.name || c.name,
          email: client.email || c.email,
          phone: client.phone || c.phone,
          address: client.address || c.address,
          city: client.city || c.city,
          province: client.province || c.province || "",
          postalCode: formatPostalCode(client.postalCode || c.postalCode),
        }));
      }
      // Defensive mapping: a malformed AI payload must never throw here.
      const safeAiItems = Array.isArray(aiItems) ? aiItems : [];
      const rows: BaseItem[] = safeAiItems.flatMap((i) => {
        try {
          const description = cleanLineItemDescription(i?.description ?? "");
          if (!description) return [];
          const quantity = Number(i?.quantity);
          const unitRate = Number(i?.unitRate);
          return [{
            id: newId(),
            description,
            quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
            basePriceUSD: Number.isFinite(unitRate) ? unitRate / (rateFactorRef.current || 1) : 0,
          }];
        } catch {
          return [];
        }
      });
      if (!rows.length) throw new Error("The AI couldn't find any line items in those notes.");
      setItems(rows);
      toast.success(`${rows.length} line items generated`, {
        description: "Tweak quantities and rates before you send.",
      });
    } catch (error) {
      const generated: BaseItem[] = generateLineItems(notes).map((g) => ({
        id: g.id,
        description: cleanLineItemDescription(g.description),
        quantity: g.quantity,
        basePriceUSD: g.rate, // catalog rates are USD
      }));
      setItems(generated);
      toast.error(error instanceof Error ? error.message : "Couldn't reach the estimator", {
        description: "Added a draft from your notes instead — check the rates.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const updateItem = (id: string, patch: Partial<LineItem>) =>
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const next: BaseItem = { ...i };
        if (patch.description !== undefined) next.description = cleanLineItemDescription(patch.description);
        if (patch.quantity !== undefined) next.quantity = patch.quantity;
        // Only a price the user types changes the base: typed value (current currency) → USD.
        if (patch.rate !== undefined) {
          const f = currencyRef.current === "USD" ? 1 : rateFactorRef.current || 1;
          next.basePriceUSD = patch.rate / f;
        }
        return next;
      }),
    );

  const addRow = () =>
    setItems((prev) => [...prev, { id: newId(), description: "", quantity: 1, basePriceUSD: 0 }]);

  const message = quoteMessage({ business, customer, total, quoteNo });

  const copyMessage = async (
    copiedToast = "Message copied to clipboard — ready to paste!",
    text = message,
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(copiedToast);
      return true;
    } catch {
      // Clipboard blocked (e.g. private browsing) — fall back to a hidden textarea copy.
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        toast.success(copiedToast);
        return true;
      } catch {
        toast.error("Couldn't copy the message — long-press the text to copy it.");
        return false;
      }
    }
  };

  // Open the native SMS app directly with the encoded summary.
  // If nothing launches, copy to clipboard so nothing is lost in privacy modes.
  const sendVia = async (link: string) => {
    try {
      window.location.href = link;
      // If the app launch was blocked the page never unloads; offer clipboard as backup.
      window.setTimeout(() => {
        if (!document.hidden) {
          toast("No messaging app opened", {
            description: "Tap Copy Text below to paste it anywhere.",
          });
        }
      }, 1500);
    } catch {
      await copyMessage(undefined, shareMessage);
    }
  };

  const openEmail = () => {
    if (items.length === 0) {
      toast.info("Nothing to send yet", {
        description: "Generate or add a line item first.",
      });
      return;
    }
    setEmailTo(customer.email);
    setEmailNote(message);
    setEmailOpen(true);
  };

  const openSend = () => {
    if (items.length === 0) {
      toast.info("Nothing to send yet", {
        description: "Generate or add a line item first.",
      });
      return;
    }
    setShareMessage(message);
    setSendOpen(true);
  };

  const sendEmail = async () => {
    if (sending) return;
    const to = emailTo.trim();
    if (!to) {
      toast.error("Add the client's email address first.");
      return;
    }
    setSending(true);
    try {
      const pdfItems = items.map(({ description, quantity, rate }) => ({ description, quantity, rate }));
      const { buildQuotePdfBase64 } = await import("@/lib/quote-pdf");
      const pdfBase64 = await buildQuotePdfBase64({
        business,
        businessContact,
        logo,
        quoteNo,
        customer,
        items: pdfItems,
        taxRate,
        taxEnabled,
        currency,
      });
      const result = await sendQuoteEmailRequest({
        to,
        message: emailNote,
        business,
        businessPhone: businessProfile.phone,
        businessEmail: businessProfile.email,
        businessAddress: businessContact.address,
        businessCity: businessContact.city,
        businessProvince: businessContact.province,
        businessPostalCode: businessContact.postalCode,
        quoteNo,
        clientName: customer.name,
        jobAddress: customer.address,
        city: customer.city,
      province: customer.province ?? "",
        postalCode: customer.postalCode,
        terms: customer.terms,
        validityDays: quoteValidityDays(customer.validityDays),
        taxRate,
        currency,
        taxEnabled,
        items: pdfItems,
        pdfBase64,
      });
      if (!result.sent) {
        showEmailError(result.error);
        return;
      }
      toast.success("Email sent successfully!", { description: `Quote sent to ${to}` });
      setEmailOpen(false);
      await markSent(quoteId);
    } catch (err) {
      console.error(err);
      showEmailError(`Unexpected error: ${emailErrorMessage(err)}`);
    } finally {
      setSending(false);
    }

    // Show the exact failure; Mail is only an opt-in action, never automatic.
    function showEmailError(reason: string) {
      console.error("Email send failed:", reason);
      toast.error("Email not sent", {
        description: reason,
        duration: 15000,
        action: {
          label: "Open Mail",
          onClick: () => {
            window.location.href = buildQuoteMailto({
              to, business, quoteNo, message: emailNote, clientName: customer.name,
              jobAddress: customer.address, city: customer.city,
      province: customer.province ?? "", postalCode: customer.postalCode,
              items, currency, taxRate, taxEnabled, terms: customer.terms, validityDays: quoteValidityDays(customer.validityDays),
            });
          },
        },
      });
    }
  };


  const onLogo = (file?: File, forSettings = false) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image for your company logo.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      if (forSettings) setSettings((s) => ({ ...s, logo_url: result }));
      else setLogo(result);
    };
    reader.onerror = () => toast.error("Couldn't read the logo. Please try another image.");
    reader.readAsDataURL(file);
  };

  const pickLogo = async (forSettings: boolean, inputId: string) => {
    try {
      const { pickImageNative } = await import("@/lib/pick-image");
      const result = await pickImageNative();
      if (result === "fallback") { document.getElementById(inputId)?.click(); return; }
      if (!result) return;
      if (forSettings) setSettings((s) => ({ ...s, logo_url: result }));
      else setLogo(result);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Couldn't open the camera. Try choosing a photo instead.");
    }
  };

  const newQuote = () => {
    dictationRef.current?.reset();
    setSelectedClientId(null);
    setQuoteOnlyClientEdits(false);
    setItems([]);
    setNotes("");
    setQuoteId(null);
    setCurrency("USD");
    setRateFactor(1);
    if (defaultCurrency !== "USD") void applyCurrency(defaultCurrency);
    setCustomer({
      name: "",
      email: "",
      phone: "",
      address: "",
      city: "",
      province: "",
      postalCode: "",
      terms: defaultTerms || "50% deposit required",
      validityDays: 30,
    });
    setTaxRate(businessProfile.taxRate);
    setQuoteNo(takeNextQuoteNo());
    toast.success("Blank quote ready");
  };

  const [profileReady, setProfileReady] = useState(false);

  // Load the signed-in contractor's saved business details.
  useEffect(() => {
    if (!user) {
      setProfileReady(true);
      return;
    }

    let active = true;
    supabase
      .from("user_profiles")
      .select("business_name, logo_url, phone, default_terms, default_currency, business_email, street_address, city, province, postal_code, tax_rate, trade")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setProfileReady(true);
        if (!data) return;

        // Account data is authoritative; device values fill any gaps (offline cache).
        const cloudRate = data.tax_rate == null ? NaN : Number(data.tax_rate);
        setBusinessProfile((p) => ({
          ...p,
          companyName: data.business_name || p.companyName,
          phone: data.phone || p.phone,
          email: data.business_email || p.email,
          address: data.street_address || p.address,
          city: data.city || p.city,
          province: data.province || p.province,
          postalCode: data.postal_code || p.postalCode,
          taxRate: Number.isFinite(cloudRate) && cloudRate >= 0 ? cloudRate : p.taxRate,
          defaultTerms: data.default_terms || p.defaultTerms,
          trade: data.trade || p.trade,
        }));
        if (Number.isFinite(cloudRate) && cloudRate >= 0 && !quoteIdRef.current) setTaxRate(cloudRate);
        if (data.logo_url) setLogo(data.logo_url);
        if (data.default_currency) {
          setDefaultCurrency(data.default_currency);
          if (!quoteIdRef.current && !currencyRestored.current && data.default_currency === "USD") setCurrency(data.default_currency);
        }
        if (data.default_terms) {
          setCustomer((c) => (quoteIdRef.current ? c : { ...c, terms: c.terms || (data.default_terms ?? "") }));
        }
      });
    return () => {
      active = false;
    };
  }, [user]);

  const openSettings = () => {
    setSettings({
      business_name: businessProfile.companyName,
      phone: businessProfile.phone,
      email: businessProfile.email,
      address: businessProfile.address,
      city: businessProfile.city,
      province: businessProfile.province,
      postal_code: businessProfile.postalCode,
      tax_rate: String(businessProfile.taxRate),
      logo_url: logo && !logo.startsWith("data:") ? logo : logo ?? "",
      default_terms: defaultTerms,
      trade: businessProfile.trade,
      default_currency: defaultCurrency,
    });
    setSettingsOpen(true);
  };

  // A legal document's "Back to settings" button arrives with ?settings=1, so the
  // dialog reopens once the account profile has finished loading.
  const search = Route.useSearch();
  const [settingsRequested, setSettingsRequested] = useState(false);
  useEffect(() => {
    if (search.settings) setSettingsRequested(true);
  }, [search.settings]);
  useEffect(() => {
    if (!settingsRequested || !deviceReady || authLoading || !profileReady) return;
    setSettingsRequested(false);
    setAccountSettingsOpen(true);
    navigate({ to: "/", search: {}, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsRequested, deviceReady, authLoading, profileReady]);


  const saveSettings = async () => {
    const rate = Number(settings.tax_rate);
    const nextProfile: BusinessProfile = {
      companyName: settings.business_name.trim(),
      phone: settings.phone.trim(),
      email: settings.email.trim(),
      address: settings.address.trim(),
      city: settings.city.trim(),
      province: settings.province.trim(),
      postalCode: settings.postal_code.trim(),
      taxRate: Number.isFinite(rate) && rate >= 0 ? rate : 13,
      defaultTerms: settings.default_terms.trim(),
      trade: settings.trade.trim(),
    };
    const s = {
      business_name: nextProfile.companyName || null,
      phone: nextProfile.phone || null,
      logo_url: settings.logo_url.trim() || null,
      default_terms: nextProfile.defaultTerms || null,
      default_currency: settings.default_currency,
      business_email: nextProfile.email || null,
      street_address: nextProfile.address || null,
      city: nextProfile.city || null,
      province: nextProfile.province || null,
      postal_code: nextProfile.postalCode || null,
      tax_rate: nextProfile.taxRate,
      trade: nextProfile.trade || null,
    };
    if (user) {
      setSavingSettings(true);
      const { error } = await supabase
        .from("user_profiles")
        .upsert({ user_id: user.id, ...s }, { onConflict: "user_id" });
      setSavingSettings(false);
      if (error) {
        toast.error("Couldn't save settings", { description: error.message });
        return;
      }
    }
    setBusinessProfile(nextProfile);
    setLogo(s.logo_url);
    setDefaultCurrency(s.default_currency);
    if (!quoteId) {
      if (s.default_currency !== currency) void applyCurrency(s.default_currency);
      if (s.default_terms) setCustomer((c) => ({ ...c, terms: s.default_terms ?? "" }));
      setTaxRate(nextProfile.taxRate);
    }
    setSettingsOpen(false);
    toast.success(user ? "Business settings saved to your account" : "Business settings saved on this device");
  };

  const saveQuote = async () => {
    if (!user) {
      navigate({ to: "/auth" });
      return;
    }
    if (items.length === 0) {
      toast.error("Nothing to save yet", { description: "Generate or add a line item first." });
      return;
    }
    setSaving(true);
    const record = {
      client_name: customer.name || null,
      client_email: customer.email || null,
      total_amount: Number(total.toFixed(2)),
      currency,
      line_items: { quoteNo, notes, directoryClientId: selectedClientId, items: baseItems.map((b) => ({ ...b, description: cleanLineItemDescription(b.description), rate: items.find((i) => i.id === b.id)?.rate ?? b.basePriceUSD })), customer, taxRate, taxEnabled, currency, rateFactor } as any,
    };
    let error;
    if (quoteId) {
      ({ error } = await supabase
        .from("quotes")
        .update({ ...record, updated_at: new Date().toISOString() })
        .eq("id", quoteId));
    } else {
      const res = await supabase
        .from("quotes")
        .insert({ ...record, user_id: user.id, status: "draft" })
        .select("id")
        .single();
      error = res.error;
      if (res.data) setQuoteId(res.data.id);
    }
    await supabase
      .from("user_profiles")
      .upsert({ user_id: user.id, business_name: business, logo_url: logo }, { onConflict: "user_id" });
    setSaving(false);
    if (error) {
      toast.error("Couldn't save this quote", { description: error.message });
      return;
    }
    const { data: history } = await supabase.from("quotes").select("*").order("created_at", { ascending: false }).limit(30);
    if (history) setSaved(history);
    toast.success(quoteId ? "Quote updated" : "Quote saved to your account");
  };

  const updateStatus = async (id: string, status: string) => {
    const prev = saved;
    setSaved((rows) => rows.map((r) => (r.id === id ? { ...r, status } : r)));
    const { error } = await supabase.from("quotes").update({ status }).eq("id", id);
    if (error) {
      setSaved(prev);
      toast.error("Couldn't update status", { description: error.message });
      return;
    }
    toast.success(`Marked as ${status}`);
  };

  const markSent = async (id: string | null) => {
    if (!id) return;
    setSaved((rows) => rows.map((r) => (r.id === id ? { ...r, status: "sent" } : r)));
    const { error } = await supabase.from("quotes").update({ status: "sent" }).eq("id", id);
    if (error) console.error("Couldn't mark quote as sent:", error.message);
  };

  const duplicateQuote = async (row: any) => {
    if (!user || duplicating) return;
    setDuplicating(row.id);
    try {
      const number = nextQuoteNumber([quoteNo, ...saved.map((r) => r.line_items?.quoteNo ?? "")]);
      const record = duplicateQuoteRecord(row, number, user.id);
      const { data, error } = await supabase.from("quotes").insert(record).select("*").single();
      if (error) throw error;
      if (!data) throw new Error("No duplicated quote returned");
      setSaved((rows) => [data, ...rows]);
      setDupConfirm(null);
      loadQuote(data, `${number} duplicated — ready for a new client`);
    } catch (error) {
      toast.error("Couldn't duplicate quote", { description: error instanceof Error ? error.message : "Try again." });
    } finally { setDuplicating(null); }
  };

  const deleteQuote = async (id: string) => {
    if (!window.confirm("Delete this quote? This can't be undone.")) return;
    const { error } = await supabase.from("quotes").delete().eq("id", id);
    if (error) {
      toast.error("Couldn't delete quote", { description: error.message });
      return;
    }
    setSaved((rows) => rows.filter((r) => r.id !== id));
    if (id === quoteId) setQuoteId(null);
    toast.success("Quote deleted");
  };

  const openSaved = async () => {
    if (!user) {
      navigate({ to: "/auth" });
      return;
    }
    setSavedOpen(true);
    const { data, error } = await supabase
      .from("quotes")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) {
      toast.error("Couldn't load your quotes", { description: error.message });
      return;
    }
    setSaved(data ?? []);
  };

  const loadQuote = (row: any, loadedMessage = "Quote loaded — saving will update it") => {
    dictationRef.current?.reset();
    const payload = (row.line_items ?? {}) as any;
    setSelectedClientId(typeof payload.directoryClientId === "string" ? payload.directoryClientId : null);
    setQuoteOnlyClientEdits(false);
    setQuoteId(row.id);
    setCurrency(row.currency ?? "USD");
    const factor = typeof payload.rateFactor === "number" && payload.rateFactor > 0 ? payload.rateFactor : 1;
    setRateFactor(factor);
    setItems(
      (Array.isArray(payload.items) ? payload.items : []).map((i: any): BaseItem => ({
        id: i.id ?? newId(),
        description: cleanLineItemDescription(i.description ?? ""),
        quantity: Number(i.quantity) || 0,
        basePriceUSD: Number(i.basePriceUSD ?? i.baseRate ?? (Number(i.rate) || 0) / factor),
      })),
    );
    setNotes(payload.notes ?? "");
    if (payload.customer) {
      setCustomer({
        name: payload.customer.name ?? "",
        email: payload.customer.email ?? "",
        phone: payload.customer.phone ?? "",
        address: payload.customer.address ?? "",
        city: payload.customer.city ?? "",
        province: payload.customer.province ?? "",
        postalCode: formatPostalCode(payload.customer.postalCode ?? payload.customer.zipCode ?? ""),
        terms: payload.customer.terms ?? (defaultTerms || "50% deposit required"),
        validityDays: quoteValidityDays(payload.customer.validityDays),
      });
    }
    if (payload.quoteNo) setQuoteNo(payload.quoteNo);
    if (typeof payload.taxRate === "number") setTaxRate(payload.taxRate);
    if (typeof payload.taxEnabled === "boolean") setTaxEnabled(payload.taxEnabled);
    setSavedOpen(false);
    if (loadedMessage) toast.success(loadedMessage);
  };

  const signOut = async () => {
    dictationRef.current?.reset();
    const uid = user?.id;
    await queryClient.cancelQueries();
    queryClient.clear();
    await clearRevenueCatIdentity().catch(() => undefined);
    await supabase.auth.signOut();
    // Clear user-specific device data: saved quotes, saved clients, business profile (+ extras).
    if (uid) clearDeviceText(`instaquote:savedQuotes:${uid}`);
    clearDeviceText(PROFILE_KEY);
    clearDeviceText("instaquote:clients");
    clearDeviceText("instaquote:businessExtras");
    clearDeviceText("instaquote:trade");
    // Guest defaults: blank business profile, no saved clients, and a fresh draft quote.
    setBusinessProfile(EMPTY_PROFILE);
    setSavedClients([]);
    setSelectedClientId(null);
    setQuoteOnlyClientEdits(false);
    setSaved([]);
    setQuoteId(null);
    setLogo(null);
    setDefaultCurrency("USD");
    setItems([]);
    setNotes("");
    setTaxEnabled(true);
    setTaxRate(EMPTY_PROFILE.taxRate);
    setCustomer({
      name: "",
      email: "",
      phone: "",
      address: "",
      city: "",
      province: "",
      postalCode: "",
      terms: "50% deposit required",
      validityDays: 30,
    });
    toast.success("Signed out");
    navigate({ to: "/auth", replace: true });
  };

  const restorePurchases = async () => {
    setRestoringPurchases(true);
    try {
      const active = await access.restore();
      if (active) toast.success("Purchases restored successfully!");
      else toast.info("No active subscription found for this Apple ID.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't restore purchases. Please try again.");
    } finally { setRestoringPurchases(false); }
  };

  const deleteAccount = async () => {
    if (deletingAccount) return;
    dictationRef.current?.reset();
    setDeletingAccount(true);
    try {
      const result = await deleteAccountRequest();
      if (!result.deleted) { toast.error(result.error ?? "Couldn't delete your account. Please try again."); return; }
      await queryClient.cancelQueries();
      queryClient.clear();
      await clearRevenueCatIdentity().catch(() => undefined);
      await supabase.auth.signOut({ scope: "local" });
      // Stop persistence effects before resetting state, or blank caches are recreated.
      setDeviceReady(false);
      clearAllDeviceStorage();
      setBusinessProfile(EMPTY_PROFILE);
      setSavedClients([]);
      setSelectedClientId(null);
      setQuoteOnlyClientEdits(false);
      setSaved([]);
      setItems([]);
      setNotes("");
      setCustomer({ name: "", email: "", phone: "", address: "", city: "", province: "", postalCode: "", terms: "" });
      setLogo(null);
      setQuoteId(null);
      setSettingsOpen(false);
      setAccountSettingsOpen(false);
      setDeleteConfirm(false);
      toast.success("Your account has been deleted.");
      await navigate({ to: "/auth", replace: true });
      clearAllDeviceStorage();
    } catch {
      toast.error("Couldn't delete your account. Please try again.");
    } finally { setDeletingAccount(false); }
  };


  if (!deviceReady || authLoading || access.loading || deletingAccount) return (
    <div role="status" aria-label="Loading InstaQuote" className="startup-screen fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-background text-foreground">
      <div className="clay-shadow grid size-20 place-items-center rounded-xl bg-primary text-primary-foreground"><Mic className="size-9" aria-hidden="true" /></div>
      <div className="text-center"><h1 className="text-3xl font-bold">InstaQuote</h1><p className="mt-1 font-mono text-xs text-muted-foreground">PRO</p></div>
      <Loader2 className="size-6 animate-spin motion-reduce:animate-none text-accent" aria-hidden="true" />
    </div>
  );

  // Auth guard: signed-out users see a clean sign-in landing, never the estimator or cached drafts.
  if (!user) {
    if (!introSeen) return <OnboardingFlow beforeAccount onDone={async () => { writeDeviceText("has_seen_onboarding", "true"); setIntroSeen(true); await navigate({ to: "/auth", search: { signup: true } }); }} onRestore={async () => false} onSignIn={() => { writeDeviceText("has_seen_onboarding", "true"); setIntroSeen(true); void navigate({ to: "/auth" }); }} />;
    return (
      <div className="app-safe-layout flex min-h-screen flex-col items-center justify-center gap-8 bg-cream px-6 text-center text-ink">
        <div className="clay-shadow grid size-24 place-items-center rounded-2xl bg-clay text-cream">
          <Mic className="size-11" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-4xl font-bold leading-tight">InstaQuote</h1>
          <p className="mt-1 font-mono text-xs tracking-widest text-muted-foreground">PRO</p>
          <p className="mx-auto mt-4 max-w-xs text-base text-muted-foreground">
            Dictate job notes on site and turn them into a priced, print-ready quote you can text or email in seconds.
          </p>
        </div>
        <Link
          to="/auth"
          className="clay-shadow flex min-h-14 w-full max-w-xs items-center justify-center rounded-2xl bg-clay text-lg font-bold text-cream"
        >
          Sign in or create an account
        </Link>
        <p className="max-w-xs text-xs text-muted-foreground">
          Your business settings, saved clients and quotes stay with your account on every device.
        </p>
      </div>
    );
  }

  // Verification hiccups never block a signed-in user; they land on the trial paywall instead.
  if (access.showOnboarding) {
    return (
      <OnboardingFlow
        initialStep={introSeen ? 2 : 0}
        onDone={access.complete}
        onRestore={access.restore}
        onSignIn={() => { void signOut().then(() => navigate({ to: "/auth" })); }}
        onTrade={async (tradeId) => {
          // Slide 2's pick lands in Business Settings straight away (device + account).
          setBusinessProfile((p) => ({ ...p, trade: tradeId }));
          if (!user) return;
          const { error } = await supabase
            .from("user_profiles")
            .upsert({ user_id: user.id, trade: tradeId }, { onConflict: "user_id" });
          if (error)
            toast.error("Couldn't save your trade to your account", { description: error.message });
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-cream text-ink">
      <div className="app-safe-layout mx-auto max-w-[430px] px-4 pt-5 pb-36 max-[360px]:pb-40">
        {/* Header */}
        <header className="app-safe-header grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
          <label onClick={(e) => { e.preventDefault(); void pickLogo(false, "header-logo-input"); }} className="clay-shadow relative grid size-12 shrink-0 cursor-pointer place-items-center rounded-xl bg-clay font-mono text-lg font-bold text-cream">
            {logo ? (
              <img src={logo} alt="Business logo" className="size-12 rounded-xl object-cover" />
            ) : (
              <Upload className="size-5" aria-hidden="true" />
            )}
            <input
              id="header-logo-input"
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label="Upload business logo"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => { onLogo(e.target.files?.[0]); e.target.value = ""; }}
            />
          </label>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1 py-1 font-semibold">
              <span className="shrink-0 text-sm">Quote #</span>
              <input
                value={quoteNo}
                onChange={(e) => setQuoteNo(e.target.value.slice(0, 40))}
                aria-label="Quote number"
                className="w-full min-w-0 rounded bg-transparent py-1 font-mono outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <input
              value={businessProfile.companyName}
              placeholder="Your Business Name — tap to edit"
              onChange={(e) => setBusiness(e.target.value)}
              aria-label="Business name"
              className="w-full truncate bg-transparent text-lg font-bold leading-tight outline-none"
            />
          </div>
          <Button
            onClick={newQuote}
            className="col-span-2 min-h-11 w-full bg-foreground text-background"
            aria-label="Start a new quote"
          >
            <Plus className="size-4 shrink-0" aria-hidden="true" />
            <span>New Quote</span>
          </Button>
        </header>

        {/* Dashboard toolbar */}
        <div className="mt-3 space-y-2">
          <p className="truncate px-1 text-xs text-inksoft">Signed in as {user.email}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={openSettings} className="min-h-12 min-w-0 gap-1.5 px-2 text-xs">
              <Settings className="size-4 shrink-0" aria-hidden="true" /> Business Information
            </Button>
            <Button variant="outline" onClick={() => void openSaved()} className="min-h-12 min-w-0 gap-1.5 px-2 text-xs">
              <FolderOpen className="size-4 shrink-0" aria-hidden="true" /> Saved Quotes
            </Button>
            <Button variant="outline" onClick={() => setAccountSettingsOpen(true)} className="min-h-12 min-w-0 gap-1.5 px-2 text-xs">
              <Settings className="size-4 shrink-0" aria-hidden="true" /> Account Settings
            </Button>
            <Button variant="outline" onClick={() => void signOut()} className="min-h-12 min-w-0 gap-1.5 px-2 text-xs">
              <LogOut className="size-4 shrink-0" aria-hidden="true" /> Sign Out
            </Button>
          </div>
        </div>

        {/* Dictate */}
        <section className="mt-5 rounded-2xl bg-card p-4 ring-1 ring-black/5">
          <h1 className="sr-only">Build a quote</h1>
            <div className="flex flex-col items-center">
            <div className="relative grid size-28 place-items-center">
              {listening && (
                <span
                  className="mic-pulse absolute size-28 rounded-full border-2 border-red-500"
                  aria-hidden="true"
                />
              )}
              <button
                onClick={toggleDictation}
                aria-pressed={listening}
                aria-label={listening ? "Stop recording" : "Start recording"}
                className={`clay-shadow relative grid size-28 touch-none place-items-center rounded-full text-cream select-none active:translate-y-0.5 ${
                  listening ? "animate-pulse bg-red-600" : "bg-clay"
                }`}
              >
                <Mic className="size-9" aria-hidden="true" />
                <span className="font-mono text-[10px] tracking-[0.2em] uppercase">
                  {listening ? "Stop" : "Tap"}
                </span>
              </button>
            </div>
            <p className="mt-4 text-base font-semibold">
              {listening ? "Tap to stop recording" : "Tap to dictate your notes"}
            </p>
            <p className="text-center text-sm text-inksoft">
              Freehand the job while your hands are still gloved.
            </p>
          </div>

          <label className="label-mono mt-4 block" htmlFor="notes">
            Notes
          </label>
          <textarea
            id="notes"
            rows={4}
            value={notes}
            onChange={(e) => {
              dictationRef.current?.reset();
              notesRef.current = e.target.value;
              setNotes(e.target.value);
            }}
            placeholder="Tap the button above to dictate or type job notes here..."
            className="mt-1 w-full resize-none rounded-xl bg-cream p-3 text-sm leading-relaxed ring-1 ring-line outline-none focus-visible:ring-2 focus-visible:ring-clay"
          />

          <button
            onClick={generate}
            disabled={generating}
            aria-busy={generating}
            className="clay-shadow-leaf mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-leaf px-4 text-sm font-semibold text-cream active:translate-y-0.5 disabled:opacity-70"
          >
            {generating && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {generating ? "Analyzing notes…" : "Generate Line-Item Quote"}
          </button>
        </section>

        {/* Line items */}
        <section className="mt-6">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-bold">Line items</h2>
            <span className="font-mono text-[11px] text-inksoft">{items.length} items</span>
          </div>

          {items.length === 0 && (
            <p className="mt-3 rounded-xl bg-card p-4 text-sm text-inksoft ring-1 ring-black/5">
              No items yet — dictate or type your notes above, then hit Generate.
            </p>
          )}

          {items.map((item, index) => (
            <div
              key={item.id}
              className="rowin mt-2 rounded-xl bg-card p-3 ring-1 ring-black/5"
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            >
              <div className="flex items-start gap-2">
                <input
                  value={item.description}
                  onChange={(e) => updateItem(item.id, { description: e.target.value })}
                  aria-label="Item description"
                  placeholder="Item description"
                  className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold outline-none"
                />
                <button
                  onClick={() => setItems((prev) => prev.filter((i) => i.id !== item.id))}
                  aria-label={`Delete ${item.description || "row"}`}
                  className="grid size-10 shrink-0 place-items-center rounded-full bg-cream text-inksoft ring-1 ring-line active:translate-y-0.5"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-[0.75fr_1fr_1.2fr] gap-2 max-[340px]:grid-cols-2">
                <label className="block min-w-0">
                  <span className="label-mono">Qty</span>
                  <QuoteNumericInput
                    value={item.quantity}
                    onValueChange={(quantity) => updateItem(item.id, { quantity })}
                    className="field mt-1 font-mono"
                  />
                </label>
                <label className="block min-w-0">
                  <span className="label-mono">Unit rate</span>
                  <QuoteNumericInput
                    value={item.rate}
                    onValueChange={(rate) => updateItem(item.id, { rate })}
                    className="field mt-1 font-mono"
                  />
                </label>
                <label className="block min-w-0 max-[340px]:col-span-2">
                  <span className="label-mono">Total</span>
                  <QuoteNumericInput
                    aria-label={`Amount for item ${index + 1}`} value={Number(lineTotal(item).toFixed(2))}
                    disabled={item.quantity <= 0}
                    onValueChange={(amount) => updateItem(item.id, { rate: rateFromAmount(amount, item.quantity) })}
                    className="field mt-1 font-mono" />
                </label>
              </div>
            </div>
          ))}

          <button
            onClick={addRow}
            className="mt-2 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-cream text-sm font-semibold ring-1 ring-line active:translate-y-0.5"
          >
            <Plus className="size-4" aria-hidden="true" /> Add row
          </button>

          {/* Totals */}
          <div className="mt-3 rounded-xl bg-ink p-4 text-cream">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm text-cream/70">Currency</span>
              <select
                value={currency}
                onChange={(e) => changeCurrency(e.target.value)}
                disabled={converting}
                aria-label="Quote currency"
                className="min-h-10 rounded-md bg-cream/10 px-2 font-mono text-sm text-cream outline-none"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code} className="text-ink">{c.code} {c.symbol}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-cream/70">Subtotal</span>
              <span className="font-mono text-sm">{money(subtotal)}</span>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-sm text-cream/70">Sales tax</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm">{money(tax)}</span>
                <Switch
                  checked={taxEnabled}
                  onCheckedChange={setTaxEnabled}
                  aria-label="Apply sales tax"
                  className="data-[state=checked]:bg-leaf"
                />
                <QuoteNumericInput
                  value={taxRate}
                  onValueChange={setTaxRate}
                  aria-label="Tax rate percent"
                  className="w-12 rounded-md bg-cream/10 px-1.5 py-1 text-center font-mono text-[11px] text-cream outline-none"
                />
              </div>
            </div>
            <div className="mt-3 flex items-end justify-between border-t border-cream/15 pt-3">
              <span className="text-sm font-semibold">Final total</span>
              <span className="font-mono text-2xl leading-none font-bold">{money(total)}</span>
            </div>
          </div>
        </section>

        {/* Client & job */}
        <section className="mt-6 rounded-2xl bg-card p-4 ring-1 ring-black/5">
          <h2 className="text-base font-bold">Client &amp; job</h2>
          <div className="mt-3 grid grid-cols-1 gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="client-name" className="label-mono">Client name</label>
                <select
                  aria-label="Saved clients"
                  value=""
                  onChange={(e) => {
                    const c = savedClients.find((s) => s.id === e.target.value);
                    if (!c) return;
                    setSelectedClientId(c.id);
                    setQuoteOnlyClientEdits(false);
                    setCustomer((prev) => ({ ...prev, name: c.name, email: c.email, phone: c.phone, address: c.address, city: c.city, province: c.province ?? "", postalCode: formatPostalCode(c.postalCode) }));
                    toast.success(`${c.name} added to this quote`);
                  }}
                  className="min-h-10 max-w-[55%] rounded-full bg-cream px-3 text-sm font-semibold ring-1 ring-black/10"
                >
                  <option value="">
                    {savedClients.length ? `Saved clients (${savedClients.length})` : "No saved clients"}
                  </option>
                  {savedClients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}{c.city.trim() ? ` — ${c.city}` : c.address.trim() ? ` — ${c.address}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <input
                id="client-name"
                value={customer.name}
                onChange={(e) => setCustomer({ ...customer, name: e.target.value })}
                placeholder="e.g. Sarah Jenkins"
                className="field mt-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-3 max-[340px]:grid-cols-1">
              <label className="block">
                <span className="label-mono">Email</span>
                <input
                  type="email"
                  value={customer.email}
                  onChange={(e) => setCustomer({ ...customer, email: e.target.value })}
                  placeholder="e.g. sarah@example.com"
                  className="field mt-1"
                />
              </label>
              <label className="block">
                <span className="label-mono">Phone</span>
                <input
                  type="tel"
                  value={customer.phone}
                  onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
                  placeholder="e.g. (416) 555-0192"
                  className="field mt-1 font-mono"
                />
              </label>
            </div>
            <label className="block">
              <span className="label-mono">Street address</span>
              <input
                value={customer.address}
                onChange={(e) => setCustomer({ ...customer, address: e.target.value })}
                placeholder="e.g. 100 Yonge Street"
                className="field mt-1"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block min-w-0">
                <span className="label-mono">City</span>
                <input
                  value={customer.city}
                  onChange={(e) => setCustomer({ ...customer, city: e.target.value })}
                  placeholder="e.g. Toronto"
                  className="field mt-1"
                />
              </label>
              <label className="block min-w-0">
                <span className="label-mono">State / Province</span>
                <input value={customer.province ?? ""} onChange={(e) => setCustomer({ ...customer, province: e.target.value })}
                  placeholder="e.g. ON" autoComplete="address-level1" className="field mt-1" />
              </label>
            </div>
            <div>
              <label className="block min-w-0">
                <span className="label-mono">Postal / ZIP code</span>
                <input
                  value={customer.postalCode}
                  onChange={(e) => setCustomer({ ...customer, postalCode: formatPostalCode(e.target.value) })}
                  placeholder="e.g. M5C 2C7"
                  className="field mt-1 font-mono"
                  autoCapitalize="characters"
                />
              </label>
            </div>
            {customer.name.trim() && clientModified && clientMatch ? (
              quoteOnlyClientEdits ? (
                <div role="status" className="rounded-xl bg-cream p-3 ring-1 ring-line">
                  <p className="text-sm font-semibold">Changes stay on this quote only</p>
                  <p className="mt-1 text-xs leading-relaxed text-inksoft">
                    {clientMatch.name}'s saved directory contact was not changed. You can save or send this quote with the edited job details.
                  </p>
                  <button
                    type="button"
                    onClick={() => setQuoteOnlyClientEdits(false)}
                    className="mt-2 min-h-10 text-sm font-semibold text-ink underline underline-offset-4"
                  >
                    Choose a directory action
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2 rounded-xl bg-cream p-3 ring-1 ring-line">
                  <div>
                    <p className="text-sm font-semibold">Choose what happens in your directory</p>
                    <p className="mt-1 text-xs leading-relaxed text-inksoft">
                      {clientChanges.address && clientChanges.contact
                        ? "Your contact and job-address edits"
                        : clientChanges.address
                          ? "This job-address edit"
                          : "These contact edits"} will stay on this quote when you save or send it. Nothing in the directory changes unless you choose an action.
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={keepClientChangesOnQuote}
                    className="clay-shadow-leaf flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-leaf px-3 text-sm font-semibold text-cream active:translate-y-0.5"
                  >
                    <Save className="size-4 shrink-0" aria-hidden="true" />
                    Keep on this quote only
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void updateClient()}
                    variant="ghost"
                    title={`Replace ${clientMatch.name}'s saved contact and address with these edited details`}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-ink/15 hover:bg-sand hover:text-ink active:translate-y-0.5"
                  >
                    <Save className="size-4 shrink-0" aria-hidden="true" />
                    Update saved contact
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void saveAsNewClient()}
                    title="Add a separate directory entry and leave the original contact unchanged"
                    className="clay-shadow flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-clay px-3 text-sm font-semibold text-cream active:translate-y-0.5"
                  >
                    <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                    Save as separate contact
                  </Button>
                  <Button
                    type="button"
                    onClick={revertClient}
                    variant="ghost"
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-ink/70 underline underline-offset-4 ring-1 ring-transparent active:text-ink"
                  >
                    <Undo2 className="size-4 shrink-0" aria-hidden="true" />
                    Revert to saved
                  </Button>
                </div>
              )
            ) : customer.name.trim() ? (
              <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-cream px-3 ring-1 ring-black/5">
                <span className="text-sm font-semibold">Save client to directory</span>
                <Switch
                  checked={clientSaved}
                  onCheckedChange={toggleSaveClient}
                  aria-label="Save client to directory"
                />
              </label>
            ) : null}
            <label className="block">
              <span className="label-mono">Payment terms</span>
              <input
                value={customer.terms}
                onChange={(e) => setCustomer({ ...customer, terms: e.target.value })}
                className="field mt-1"
              />
            </label>
            <label className="block">
              <span className="label-mono">Quote Validity Period (days)</span>
              <input type="text" inputMode="numeric" pattern="[0-9]*"
                value={customer.validityDays ?? ""} placeholder="e.g. 30"
                onChange={(e) => { if (/^[0-9]*$/.test(e.target.value)) setCustomer({ ...customer, validityDays: parseValidityInput(e.target.value) }); }}
                onBlur={() => setCustomer((c) => ({ ...c, validityDays: quoteValidityDays(c.validityDays) }))}
                className="field mt-1" />
            </label>
          </div>
        </section>
      </div>

      {/* Sticky action bar */}
      <div className="no-print fixed right-0 bottom-0 left-0 z-10 bg-gradient-to-t from-background via-background/95 to-transparent">
        <div className="app-safe-actions mx-auto max-w-[430px] px-3 pt-2 pb-4">
          <div className="clay-shadow grid grid-cols-4 gap-1.5 rounded-2xl bg-card p-2 ring-1 ring-black/5">
            <button
              onClick={saveQuote}
              disabled={saving}
              aria-busy={saving}
              aria-label="Save quote to my account"
              className="clay-shadow-ink flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-ink px-0.5 text-[11px] leading-none font-semibold text-cream active:translate-y-0.5 disabled:opacity-60 max-[360px]:text-[10px]"
            >
              {saving ? (
                <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span className="whitespace-nowrap">{saving ? "Saving…" : "Save Quote"}</span>
            </button>
            <button
              onClick={() => {
                if (items.length === 0) {
                  toast.info("Nothing to preview yet", {
                    description: "Generate or add a line item first.",
                  });
                  return;
                }
                setPreviewOpen(true);
              }}
              aria-label="View quote PDF"
              className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-cream px-1 text-[11px] leading-none font-semibold text-ink ring-1 ring-line active:translate-y-0.5 max-[360px]:text-[10px]"
            >
              <FileText className="size-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">View PDF</span>
            </button>
            <button
              onClick={openEmail}
              aria-label="Email quote PDF"
              className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-cream px-1 text-[11px] leading-none font-semibold text-ink ring-1 ring-line active:translate-y-0.5 max-[360px]:text-[10px]"
            >
              <Mail className="size-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Email PDF</span>
            </button>
            <button
              onClick={openSend}
              aria-label="Text or share this quote"
              className="clay-shadow flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-clay px-0.5 text-[11px] leading-none font-semibold text-cream active:translate-y-0.5 max-[360px]:text-[10px]"
            >
              <MessageSquare className="size-4 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Text / Share</span>
            </button>
          </div>
        </div>
      </div>

      {/* Hidden print-only copy of the quote — printed instead of the dialog */}
      {mounted &&
        createPortal(
          <div className="print-sheet hidden print:block" aria-hidden="true">
            <QuoteSheet
          business={business}
          businessContact={businessContact}
          logo={logo}
          quoteNo={quoteNo}
          customer={customer}
          items={items}
          subtotal={subtotal}
          tax={tax}
          total={total}
          taxRate={taxRate}
          taxEnabled={taxEnabled}
            />
          </div>,
          document.body,
        )}


      {/* PDF preview */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="no-print max-h-[90dvh] min-w-0 overflow-x-hidden overflow-y-auto bg-white p-0 sm:max-w-3xl" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader className="no-print px-4 pt-4 pr-12">
            <DialogTitle>Quote preview — {quoteNo}</DialogTitle>
            <DialogDescription>
              Print-ready letter page. Choose "Save as PDF" as the destination in the print dialog.
            </DialogDescription>
          </DialogHeader>
          <QuoteSheet
            business={business}
            businessContact={businessContact}
            logo={logo}
            quoteNo={quoteNo}
            customer={customer}
            items={items}
            subtotal={subtotal}
            tax={tax}
            total={total}
            taxRate={taxRate}
            taxEnabled={taxEnabled}
          />
          <div className="no-print sticky bottom-0 flex gap-3 border-t border-line bg-white p-3">
            <Button
              onClick={async () => {
                const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean }; webkit?: { messageHandlers?: unknown } };
                const isNative = !!w.Capacitor?.isNativePlatform?.() || (!!w.webkit?.messageHandlers && !/Safari\//.test(navigator.userAgent));
                if (!isNative) return window.print();
                try {
                  const { buildQuotePdfBase64 } = await import("@/lib/quote-pdf");
                  const b64 = await buildQuotePdfBase64({
                    business, businessContact, logo, quoteNo, customer,
                    items: items.map(({ description, quantity, rate }) => ({ description, quantity, rate })),
                    taxRate, taxEnabled, currency,
                  });
                  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                  const name = `Quote_${quoteNo.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
                  const file = new File([bytes], name, { type: "application/pdf" });
                  if (navigator.canShare?.({ files: [file] })) {
                    await navigator.share({ files: [file], title: `Quote ${quoteNo}` });
                  } else {
                    const url = URL.createObjectURL(file);
                    window.open(url, "_blank") ?? (window.location.href = url);
                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                  }
                } catch (err) {
                  if (err instanceof Error && err.name === "AbortError") return;
                  toast.error("Couldn't create the PDF", { description: err instanceof Error ? err.message : "Please try again." });
                }
              }}
              className="clay-shadow min-h-12 flex-1 rounded-xl bg-clay text-sm font-semibold text-cream active:translate-y-0.5"
            >
              Print / Save as PDF
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Send modal */}
      <Dialog open={sendOpen} onOpenChange={setSendOpen}>
        <DialogContent className="sm:max-w-md" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader className="pr-10">
            <DialogTitle>Send SMS or Copy Summary</DialogTitle>
            <DialogDescription>
              Send a quick text message or copy the quote summary to send from your own apps.
            </DialogDescription>
          </DialogHeader>
          <textarea
            rows={9}
            value={shareMessage}
            onChange={(e) => setShareMessage(e.target.value)}
            aria-label="Quote summary message"
            className="field w-full resize-none leading-relaxed"
          />
          <div className="flex flex-col gap-1">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                title="Opens SMS/Messages with the quote text."
                aria-describedby="share-sms-help"
                onClick={() => {
                  void markSent(quoteId);
                  void sendVia(
                    `sms:${customer.phone.replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(shareMessage)}`,
                  );
                }}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-cream px-2 py-2 text-center text-[13px] font-semibold leading-snug ring-1 ring-line active:translate-y-0.5"
              >
                <MessageSquare className="size-4 shrink-0" aria-hidden="true" />
                <span>Send Text (SMS)</span>
              </button>
              <button
                type="button"
                title="Copies the summary so you can paste it into your email."
                aria-describedby="share-email-help"
                onClick={() =>
                  void copyMessage(
                    "Summary copied! Ready to paste into your email or messaging app.",
                    shareMessage,
                  )
                }
                className="clay-shadow flex min-h-12 items-center justify-center gap-2 rounded-xl bg-clay px-2 py-2 text-center text-[13px] font-semibold leading-snug text-cream active:translate-y-0.5"
              >
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                <span>Copy Summary for Email</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <p id="share-sms-help" className="text-center text-[11px] leading-snug text-inksoft">
                Opens SMS/Messages with the quote text.
              </p>
              <p id="share-email-help" className="text-center text-[11px] leading-snug text-inksoft">
                Copies the summary so you can paste it into your email.
              </p>
            </div>
          </div>
          <button
            onClick={() => void copyMessage(undefined, shareMessage)}
            title="Copies the text summary to your clipboard."
            aria-describedby="share-copy-help"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-inksoft underline underline-offset-4"
          >
            <Copy className="size-4 shrink-0" aria-hidden="true" />
            Copy Text
          </button>
          <p id="share-copy-help" className="-mt-2 text-center text-[11px] leading-snug text-inksoft">
            Copies the text summary to your clipboard.
          </p>
        </DialogContent>
      </Dialog>

      {/* Send by email */}
      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-md" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Email this quote</DialogTitle>
            <DialogDescription>
              The quote {quoteNo} — with the full item table and totals — is sent as a clean,
              printable email.
            </DialogDescription>
          </DialogHeader>
          <label className="block">
            <span className="label-mono">Client email</span>
            <input
              type="email"
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
              placeholder="client@example.com"
              className="field mt-1"
            />
          </label>
          <label className="block">
            <span className="label-mono">Message</span>
            <textarea
              rows={8}
              value={emailNote}
              onChange={(e) => setEmailNote(e.target.value)}
              className="field mt-1 resize-none leading-relaxed"
            />
          </label>
          <Button
            onClick={sendEmail}
            disabled={sending}
            aria-busy={sending}
            className="clay-shadow flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-clay text-sm font-semibold text-cream active:translate-y-0.5 disabled:opacity-70"
          >
            {sending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Sending…
              </>
            ) : (
              <>
                <Mail className="size-4" aria-hidden="true" /> Send email
              </>
            )}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Microphone permission help */}
      <Dialog open={micDenied} onOpenChange={setMicDenied}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Microphone access is off</DialogTitle>
            <DialogDescription>
              Dictation needs your microphone. To turn it on:
            </DialogDescription>
          </DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-inksoft">
            <li>Tap the lock or site-settings icon in your browser's address bar.</li>
            <li>Find <strong className="text-ink">Microphone</strong> and set it to <strong className="text-ink">Allow</strong>.</li>
            <li>Come back here and tap Try Again below.</li>
          </ol>
          <p className="text-xs text-inksoft">
            On iPhone you may also need Settings → Safari (or your browser) → Microphone → Allow.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => setMicDenied(false)}
              className="field min-h-12 flex-1 rounded-xl px-4 text-sm font-semibold"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => {
                setMicDenied(false);
                void dictationRef.current?.start();
              }}
              className="clay-shadow min-h-12 flex-1 rounded-xl bg-clay px-4 text-sm font-bold text-cream"
            >
              Try Again
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Saved quotes */}
      <Dialog open={savedOpen} onOpenChange={setSavedOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
          <DialogHeader className="pr-10">
            <DialogTitle>Your saved quotes</DialogTitle>
            <DialogDescription>
              Tap a quote to load it back into the editor.
            </DialogDescription>
          </DialogHeader>
          {saved.length === 0 ? (
            <p className="py-6 text-center text-sm text-inksoft">
              No saved quotes yet. Save one with the Save Quote button.
            </p>
          ) : (
            <ul className="space-y-2">
              {saved.map((row) => (
                <li key={row.id} className="field rounded-xl p-2">
                  <button
                    type="button"
                    onClick={() => loadQuote(row)}
                    className="grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-lg px-2 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {row.client_name || "Unnamed client"}
                        {row.id === quoteId && <span className="ml-1 text-xs text-leaf">· editing</span>}
                      </span>
                      <span className="label-mono block break-words text-xs text-inksoft">
                        {(row.line_items?.quoteNo ?? "").toString()}{" "}
                        {new Date(row.created_at).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="label-mono col-span-2 break-words text-sm font-bold">
                      {money(Number(row.total_amount) || 0, row.currency ?? "USD")}
                    </span>
                  </button>
                  <div className="mt-1 space-y-1.5 px-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <select
                        value={row.status}
                        onChange={(e) => updateStatus(row.id, e.target.value)}
                        aria-label="Quote status"
                        className="min-h-10 w-28 shrink-0 rounded-lg bg-cream px-1.5 text-sm font-semibold ring-1 ring-line"
                      >
                        <option value="draft">Draft</option>
                        <option value="sent">Sent</option>
                        <option value="accepted">Accepted</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => deleteQuote(row.id)}
                        aria-label="Delete quote"
                        className="grid size-10 shrink-0 place-items-center rounded-lg bg-cream text-destructive ring-1 ring-line active:translate-y-0.5"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                    <Button type="button" variant="outline" size="sm" title="Duplicate as New Quote (for new client)" aria-label="Duplicate as New Quote (for new client)" aria-haspopup="dialog" disabled={duplicating !== null} onClick={() => setDupConfirm(row)} className="h-10 w-full min-w-0 gap-1 rounded-lg bg-cream px-2 text-sm font-semibold text-ink">
                      {duplicating === row.id ? <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Copy className="size-4 shrink-0" aria-hidden="true" />}
                      <span className="truncate">Duplicate Quote</span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      {/* Duplicate confirmation */}
      <Dialog
        open={dupConfirm !== null}
        onOpenChange={(open) => {
          if (!open && duplicating === null) setDupConfirm(null);
        }}
      >
        <DialogContent className="sm:max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader className="pr-12">
            <DialogTitle>Duplicate as New Quote?</DialogTitle>
            <DialogDescription>
              This creates a fresh copy of all line items, quantities, and pricing for a new
              client. Client name and contact details will be left blank for you to fill in.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={duplicating !== null}
              onClick={() => setDupConfirm(null)}
              className="min-h-12 rounded-xl bg-cream px-4 text-sm font-semibold text-ink ring-1 ring-line"
            >
              Cancel
            </Button>
            <Button
              type="button"
              aria-busy={duplicating !== null}
              disabled={duplicating !== null}
              onClick={() => dupConfirm && void duplicateQuote(dupConfirm)}
              className="clay-shadow min-h-12 rounded-xl bg-clay px-4 text-sm font-semibold text-cream active:translate-y-0.5 disabled:opacity-70"
            >
              {duplicating !== null ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              Duplicate Quote
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Business settings */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader className="pr-12">
            <DialogTitle>Business Information</DialogTitle>
            <DialogDescription>These details pre-fill every new quote.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {([
              ["business_name", "Business name", "text", "e.g. Copperline Roofing"],
              ["phone", "Phone number", "tel", "e.g. (416) 555-0100"],
              ["email", "Business email", "email", "e.g. you@yourbusiness.com"],
              ["address", "Street address", "text", "e.g. 100 Yonge Street"],
            ] as const).map(([key, label, type, ph]) => (
              <label key={key} className="block">
                <span className="label-mono">{label}</span>
                <input
                  type={type}
                  value={settings[key]}
                  placeholder={ph}
                  onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
                  className="field mt-1 min-h-12 w-full rounded-xl px-3"
                />
              </label>
            ))}
            <div className="grid grid-cols-2 gap-3">
              {([
                ["city", "City", "e.g. Toronto"],
                ["province", "State / Province", "e.g. ON"],
              ] as const).map(([key, label, ph]) => (
                <label key={key} className="block min-w-0">
                  <span className="label-mono">{label}</span>
                  <input
                    value={settings[key]}
                    placeholder={ph}
                    autoComplete={key === "province" ? "address-level1" : undefined}
                    onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
                    className="field mt-1 min-h-12 w-full rounded-xl px-3"
                  />
                </label>
              ))}
            </div>
            <label className="block">
              <span className="label-mono">Postal / ZIP code</span>
              <input
                value={settings.postal_code}
                placeholder="e.g. M5C 2C7"
                onChange={(e) => setSettings((s) => ({ ...s, postal_code: e.target.value }))}
                className="field mt-1 min-h-12 w-full rounded-xl px-3"
              />
            </label>
            <label className="block">
              <span className="label-mono">Default tax rate (%)</span>
              <QuoteNumericInput
                inputMode="decimal"
                value={numericDraftValue(settings.tax_rate)}
                onValueChange={(next) => setSettings((s) => ({ ...s, tax_rate: String(next) }))}
                className="field mt-1 min-h-12 w-full rounded-xl px-3"
              />
            </label>
            {([
              ["default_terms", "Default payment terms", "text", "e.g. 50% deposit required"],
            ] as const).map(([key, label, type, ph]) => (
              <label key={key} className="block">
                <span className="label-mono">{label}</span>
                <input
                  type={type}
                  value={settings[key]}
                  placeholder={ph}
                  onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
                  className="field mt-1 min-h-12 w-full rounded-xl px-3"
                />
              </label>
            ))}
            <div className="space-y-2">
              <p className="label-mono">Company logo</p>
              {settings.logo_url && (
                <img src={settings.logo_url} alt="Company logo preview" className="size-16 rounded-md border border-line object-contain" />
              )}
              <input
                id="settings-company-logo"
                type="file"
                accept="image/*"
                aria-label="Company logo file"
                className="sr-only"
                onChange={(event) => {
                  onLogo(event.target.files?.[0], true);
                  event.target.value = "";
                }}
              />
              <div className={`grid gap-2 ${settings.logo_url ? "grid-cols-2" : "grid-cols-1"}`}>
                <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => void pickLogo(true, "settings-company-logo")}>
                  <Upload className="size-4 shrink-0" aria-hidden="true" />
                  {settings.logo_url ? "Change Logo" : "Upload Company Logo"}
                </Button>
                {settings.logo_url && (
                  <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => setSettings((s) => ({ ...s, logo_url: "" }))}>
                    <Trash2 className="size-4 shrink-0" aria-hidden="true" /> Remove Logo
                  </Button>
                )}
              </div>
              <label className="block">
                <span className="label-mono">Logo URL</span>
                <input type="url" value={settings.logo_url.startsWith("data:") ? "" : settings.logo_url} placeholder="e.g. https://…"
                  onChange={(event) => setSettings((s) => ({ ...s, logo_url: event.target.value }))}
                  className="field mt-1 min-h-12 w-full rounded-xl px-3" />
              </label>
            </div>
            <label className="block">
              <span className="label-mono">Trade</span>
              <select
                value={settings.trade}
                onChange={(e) => setSettings((s) => ({ ...s, trade: e.target.value }))}
                className="field mt-1 min-h-12 w-full rounded-xl px-3"
              >
                {TRADES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label-mono">Default currency</span>
              <select
                value={settings.default_currency}
                onChange={(e) => setSettings((s) => ({ ...s, default_currency: e.target.value }))}
                className="field mt-1 min-h-12 w-full rounded-xl px-3"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>{c.label}</option>
                ))}
              </select>
            </label>
          </div>
          <Button onClick={() => void saveSettings()} disabled={savingSettings} aria-busy={savingSettings} className="min-h-12 w-full">
            {savingSettings && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {savingSettings ? "Saving…" : "Save Business Information"}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={accountSettingsOpen} onOpenChange={setAccountSettingsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader className="pr-12">
            <DialogTitle>Account Settings</DialogTitle>
            <DialogDescription>Manage your account and subscription.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4">
            <span className="label-mono">Legal</span>
            <LegalLink href={PRIVACY_POLICY_URL} className="text-sm font-semibold underline underline-offset-4">
              Privacy Policy
            </LegalLink>
            <Link to="/terms" className="text-sm font-semibold underline underline-offset-4">
              Terms of Service
            </Link>
          </div>
          {user && <AccountProfileSection user={user} onSignOut={() => { setAccountSettingsOpen(false); void signOut(); }} />}
          <div className="space-y-3 border-t border-line pt-4">
            {access.proAccess && <p className="text-sm font-semibold text-leaf">Pro subscription active</p>}
            <Button variant="outline" className="min-h-12 w-full" disabled={restoringPurchases}
              onClick={() => void restorePurchases()} aria-busy={restoringPurchases}>
              {restoringPurchases && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {restoringPurchases ? "Restoring…" : "Restore Purchases"}
            </Button>
            <Button variant="destructive" className="min-h-12 w-full" onClick={() => setDeleteConfirm(true)}>
              <Trash2 className="size-4" aria-hidden="true" /> Delete Account
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={deleteConfirm} onOpenChange={(open) => { if (!deletingAccount) setDeleteConfirm(open); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader className="pr-10">
            <DialogTitle>Delete your account?</DialogTitle>
            <DialogDescription>
              This permanently deletes your account, saved quotes, clients, and business profile, and clears this device's saved data. This cannot be undone.
              Deleting your account does not cancel an Apple subscription. Cancel it separately in App Store Account Settings before deleting.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" className="min-h-12" disabled={deletingAccount} onClick={() => setDeleteConfirm(false)}>Cancel</Button>
            <Button variant="destructive" className="min-h-12" disabled={deletingAccount} onClick={() => void deleteAccount()} aria-busy={deletingAccount}>
              {deletingAccount && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {deletingAccount ? "Deleting…" : "Delete Account"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
