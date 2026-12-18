import { isPulseAndroid } from "@/constants/build-profile";
import { forgetPulseHost } from "./pulse-targets";
import { forgetTasks } from "./pulse-tasks";
import { revokeSubscription, startSubscription } from "./internal/subscriptions";
import type { RevokePushNotificationsInput, StartPushNotificationsInput } from "./internal/types";

export function startPushNotifications(input: StartPushNotificationsInput): () => void {
  if (isPulseAndroid) return () => undefined;
  return startSubscription(input);
}

export function revokePushNotifications(input: RevokePushNotificationsInput): Promise<void> {
  if (isPulseAndroid)
    return Promise.allSettled([forgetPulseHost(input.serverId), forgetTasks(input.serverId)]).then(
      () => undefined,
    );
  return revokeSubscription(input).catch((error) => {
    console.warn("[PushNotifications] Failed to remove local push subscription", error);
  });
}
