import { isPulseBuild } from "./build-profile";

export const PRODUCT_NAME = isPulseBuild ? "Paseo Pulse" : "Paseo";

export function replaceProductName(text: string, pulseBuild: boolean): string {
  return pulseBuild ? text.replace(/\bPaseo\b(?! Pulse)/g, "Paseo Pulse") : text;
}

/** Replace the upstream product name in shared translated copy for the Pulse build. */
export function localizeProductName(text: string): string {
  return replaceProductName(text, isPulseBuild);
}

/** i18next post-processor for translated strings shown by the Pulse app. */
export const productBrandPostProcessor = {
  type: "postProcessor" as const,
  name: "pulseProductBrand",
  process(value: string | string[]): string | string[] {
    return Array.isArray(value) ? value.map(localizeProductName) : localizeProductName(value);
  },
};
