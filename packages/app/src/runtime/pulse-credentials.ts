import { requireOptionalNativeModule } from "expo-modules-core";
import { isPulseAndroid } from "@/constants/build-profile";

export interface HostCredentialStore {
  get(serverId: string): Promise<string | null>;
  set(serverId: string, password: string): Promise<void>;
  remove(serverId: string): Promise<void>;
}

interface NativePulseCredentials {
  get(serverId: string): Promise<string | null>;
  set(serverId: string, password: string): Promise<boolean>;
  remove(serverId: string): Promise<boolean>;
}

export function pulseCredentialStore(): HostCredentialStore | null {
  if (!isPulseAndroid) return null;
  const native = requireOptionalNativeModule<NativePulseCredentials>("PulseCredentials");
  if (!native) return null;
  return {
    get: (serverId) => native.get(serverId),
    set: async (serverId, password) => {
      if (!(await native.set(serverId, password))) throw new Error("secure write failed");
    },
    remove: async (serverId) => {
      if (!(await native.remove(serverId))) throw new Error("secure removal failed");
    },
  };
}
