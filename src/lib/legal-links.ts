import { Capacitor } from "@capacitor/core";

export const PRIVACY_POLICY_URL = "https://instaquote.hkosolutions.ca/privacy";
export const TERMS_OF_USE_URL = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";

/** Only intercept native links; normal web anchors retain new-tab behavior. */
export async function openNativeLegalLink(url: string): Promise<void> {
  const { Browser } = await import("@capacitor/browser");
  await Browser.open({ url });
}

export function shouldOpenLegalLinkNatively(): boolean {
  return Capacitor.isNativePlatform();
}