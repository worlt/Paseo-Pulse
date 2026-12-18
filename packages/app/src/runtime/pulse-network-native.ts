import { requireOptionalNativeModule } from "expo-modules-core";

interface PulseNetwork {
  addListener(event: "networkRestored", listener: () => void): { remove(): void };
  prepare(): boolean;
  networkFor(address: string): string | null;
}

export function pulseNetwork() {
  return requireOptionalNativeModule<PulseNetwork>("PulseNetwork");
}
